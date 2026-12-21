package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"net/http"
	"strings"
	"time"

	"webdb/internal/auth"
	"webdb/internal/realtime"
	"webdb/internal/store"
)

const maxRequestBodyBytes = 2 << 20 // 2 MB

// Server handles HTTP API requests, SSE event streaming, and embedded static assets.
type Server struct {
	store   *store.Store
	broker  *realtime.Broker
	webFS   fs.FS
	port    int
	dataDir string
	limiter *auth.RateLimiter
}

// New creates a configured HTTP handler with all API routes, security headers, and static files.
func New(st *store.Store, broker *realtime.Broker, webFS fs.FS, port int, dataDir string) http.Handler {
	s := &Server{
		store:   st,
		broker:  broker,
		webFS:   webFS,
		port:    port,
		dataDir: dataDir,
		limiter: auth.NewRateLimiter(),
	}

	mux := http.NewServeMux()

	// Public auth routes
	mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/setup", s.handleAuthSetup)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)

	// Authenticated routes
	mux.HandleFunc("PUT /api/settings/name", s.requireAuth(s.handleUpdateAppName))
	mux.HandleFunc("POST /api/auth/change-passcode", s.requireAuth(s.handleChangePasscode))
	mux.HandleFunc("GET /api/data", s.requireAuth(s.handleGetData))
	mux.HandleFunc("GET /api/trash", s.requireAuth(s.handleGetTrash))
	mux.HandleFunc("POST /api/trash/{id}/restore", s.requireAuth(s.handleRestoreTrash))
	mux.HandleFunc("POST /api/fields", s.requireAuth(s.handleCreateField))
	mux.HandleFunc("PUT /api/fields/reorder", s.requireAuth(s.handleReorderFields))
	mux.HandleFunc("PUT /api/fields/{id}", s.requireAuth(s.handleUpdateField))
	mux.HandleFunc("DELETE /api/fields/{id}", s.requireAuth(s.handleDeleteField))
	mux.HandleFunc("POST /api/records", s.requireAuth(s.handleCreateRecord))
	mux.HandleFunc("PUT /api/records/{id}", s.requireAuth(s.handleUpdateRecord))
	mux.HandleFunc("DELETE /api/records/{id}", s.requireAuth(s.handleDeleteRecord))
	mux.HandleFunc("GET /api/server-info", s.requireAuth(s.handleServerInfo))
	mux.HandleFunc("GET /api/events", s.requireAuth(s.handleEvents))

	// Embedded static files
	fileServer := http.FileServer(http.FS(webFS))
	mux.Handle("/", fileServer)

	return securityHeaders(mux)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": msg})
}

func writeUnauthorized(w http.ResponseWriter) {
	writeJSON(w, http.StatusUnauthorized, map[string]any{
		"error": "A munkamenet lejárt vagy érvénytelen. Kérjük, jelentkezzen be újra.",
		"code":  "UNAUTHORIZED",
	})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.UseNumber()
	if err := dec.Decode(dst); err != nil {
		return errors.New("érvénytelen kérésformátum")
	}
	return nil
}

func rawSessionToken(r *http.Request) string {
	c, err := r.Cookie(auth.SessionCookieName)
	if err != nil {
		return ""
	}
	return c.Value
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := rawSessionToken(r)
		if _, ok := s.store.ValidateSession(token); !ok {
			writeUnauthorized(w)
			return
		}
		next(w, r)
	}
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	initialized := s.store.IsInitialized()
	authenticated := false
	if initialized {
		_, authenticated = s.store.ValidateSession(rawSessionToken(r))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"initialized":   initialized,
		"authenticated": authenticated,
		"appName":       s.store.AppName(),
	})
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AppName  string `json:"appName"`
		Passcode string `json:"passcode"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawToken, err := s.store.SetupPasscode(body.AppName, body.Passcode, auth.ClientIP(r))
	if err != nil {
		switch {
		case errors.Is(err, store.ErrAlreadyInitialized):
			writeError(w, http.StatusConflict, "A jelszó már korábban be lett állítva.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a beállításokat.")
		}
		return
	}

	auth.SetSessionCookie(w, r, rawToken, int(auth.SessionTTL.Seconds()))
	writeJSON(w, http.StatusCreated, map[string]any{
		"initialized":   true,
		"authenticated": true,
		"appName":       s.store.AppName(),
	})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	ip := auth.ClientIP(r)
	if allowed, wait := s.limiter.Allow(ip); !allowed {
		mins := int(math.Ceil(wait.Minutes()))
		if mins < 1 {
			mins = 1
		}
		writeError(w, http.StatusTooManyRequests, fmt.Sprintf("Túl sok sikertelen próbálkozás. Kérjük, várjon kb. %d percet.", mins))
		return
	}

	var body struct {
		Passcode string `json:"passcode"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawToken, err := s.store.Login(body.Passcode, ip)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotInitialized):
			writeError(w, http.StatusPreconditionFailed, "Előbb állítsa be az adatbázis nevét és jelszavát az első indításkor.")
		case errors.Is(err, store.ErrInvalidPasscode):
			s.limiter.RecordFailure(ip)
			writeError(w, http.StatusUnauthorized, "Hibás jelszó. Kérjük, próbálja újra.")
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült a bejelentkezés.")
		}
		return
	}

	s.limiter.Reset(ip)
	auth.SetSessionCookie(w, r, rawToken, int(auth.SessionTTL.Seconds()))
	writeJSON(w, http.StatusOK, map[string]any{
		"initialized":   true,
		"authenticated": true,
		"appName":       s.store.AppName(),
	})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	_ = s.store.Logout(rawSessionToken(r))
	auth.ClearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleUpdateAppName(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AppName string `json:"appName"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	updated, err := s.store.UpdateAppName(body.AppName)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani az adatbázis nevét.")
		}
		return
	}

	s.broker.Publish("settings_changed", map[string]any{
		"appName": updated,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"appName": updated,
	})
}

func (s *Server) handleChangePasscode(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CurrentPasscode string `json:"currentPasscode"`
		NewPasscode     string `json:"newPasscode"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if err := s.store.ChangePasscode(body.CurrentPasscode, body.NewPasscode); err != nil {
		switch {
		case errors.Is(err, store.ErrInvalidPasscode):
			writeError(w, http.StatusUnauthorized, "A jelenlegi jelszó hibás.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani a jelszót.")
		}
		return
	}

	auth.ClearSessionCookie(w, r)
	s.broker.Publish("auth_invalidated", map[string]any{
		"reason": "passcode_changed",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                 true,
		"reauthentication":   true,
		"message":            "A jelszó módosult. Minden csatlakozott eszközön újra be kell jelentkezni.",
	})
}

func (s *Server) handleGetData(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"appName":    s.store.AppName(),
		"fields":     s.store.ListActiveFields(),
		"records":    s.store.ListRecords(),
		"trashCount": s.store.TrashCount(),
	})
}

func (s *Server) handleGetTrash(w http.ResponseWriter, r *http.Request) {
	items := s.store.ListTrash()
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"count": len(items),
	})
}

func (s *Server) handleRestoreTrash(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	rec, err := s.store.RestoreRecord(id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "A visszaállítandó elem nem található a lomtárban.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült visszaállítani a sort.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "restore", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleCreateField(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name     string          `json:"name"`
		Type     store.FieldType `json:"type"`
		Required bool            `json:"required"`
		Options  []string        `json:"options"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	field, err := s.store.CreateField(body.Name, body.Type, body.Required, body.Options)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült létrehozni a mezőt.")
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "create", "id": field.ID})
	writeJSON(w, http.StatusCreated, map[string]any{"field": field})
}

func (s *Server) handleUpdateField(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Name     string          `json:"name"`
		Type     store.FieldType `json:"type"`
		Required bool            `json:"required"`
		Options  []string        `json:"options"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	field, err := s.store.UpdateField(id, body.Name, body.Type, body.Required, body.Options)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó mező nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani a mezőt.")
		}
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "update", "id": field.ID})
	writeJSON(w, http.StatusOK, map[string]any{"field": field})
}

func (s *Server) handleReorderFields(w http.ResponseWriter, r *http.Request) {
	var body struct {
		OrderedIDs []string `json:"orderedIds"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.ReorderFields(body.OrderedIDs); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült menteni a mezők sorrendjét.")
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "reorder"})
	writeJSON(w, http.StatusOK, map[string]any{"fields": s.store.ListActiveFields()})
}

func (s *Server) handleDeleteField(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if err := s.store.ArchiveField(id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Az eltávolítandó mező nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült eltávolítani a mezőt.")
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "archive", "id": id})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCreateRecord(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Values map[string]any `json:"values"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rec, err := s.store.CreateRecord(body.Values)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült menteni az új sort.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "create", "id": rec.ID})
	writeJSON(w, http.StatusCreated, map[string]any{"record": rec})
}

func (s *Server) handleUpdateRecord(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Values map[string]any `json:"values"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rec, err := s.store.UpdateRecord(id, body.Values)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó sor nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani a sort.")
		}
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "update", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleDeleteRecord(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	deleted, err := s.store.SoftDeleteRecord(id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Az eltávolítandó sor nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült eltávolítani a sort.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "soft_delete", "id": deleted.ID})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"deleted":    deleted,
		"trashCount": s.store.TrashCount(),
	})
}

func (s *Server) handleServerInfo(w http.ResponseWriter, r *http.Request) {
	lanURLs, tailscaleURLs := DiscoverAddresses(s.port)
	writeJSON(w, http.StatusOK, map[string]any{
		"port":           s.port,
		"localUrl":       fmt.Sprintf("http://localhost:%d", s.port),
		"lanUrls":        lanURLs,
		"tailscaleUrls":  tailscaleURLs,
		"dataDir":        s.store.DataDir(),
		"backupDir":      s.store.BackupDir(),
		"activeSessions": s.store.ActiveSessionCount(),
	})
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "A böngésző nem támogatja az élő szinkronizációt.")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	subID, ch := s.broker.Subscribe()
	defer s.broker.Unsubscribe(subID)

	fmt.Fprintf(w, "event: connected\ndata: {\"ok\":true}\n\n")
	flusher.Flush()

	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			_, _ = fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case ev, open := <-ch:
			if !open {
				return
			}
			data, err := json.Marshal(ev.Payload)
			if err != nil {
				data = []byte("{}")
			}
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.Type, data)
			flusher.Flush()
			if ev.Type == "auth_invalidated" {
				return
			}
		}
	}
}
