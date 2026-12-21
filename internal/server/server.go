package server

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"webdb/internal/auth"
	"webdb/internal/realtime"
	"webdb/internal/store"
)

const maxRequestBodyBytes = 2 << 20 // 2 MB

type sessionContextKey struct{}

func sessionFromContext(r *http.Request) store.Session {
	sess, _ := r.Context().Value(sessionContextKey{}).(store.Session)
	return sess
}

func partyInfoFromSession(sess store.Session) store.PartyInfo {
	return store.PartyInfo{
		ID:          sess.PartyID,
		Name:        sess.PartyName,
		HasPasscode: true,
	}
}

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
	mux.HandleFunc("PUT /api/settings/parties", s.requireAuth(s.handleUpdateParties))
	mux.HandleFunc("POST /api/auth/change-passcode", s.requireAuth(s.handleChangePasscode))
	mux.HandleFunc("GET /api/data", s.requireAuth(s.handleGetData))
	mux.HandleFunc("GET /api/trash", s.requireAuth(s.handleGetTrash))
	mux.HandleFunc("POST /api/trash/{id}/restore", s.requireAuth(s.handleRestoreTrash))
	mux.HandleFunc("POST /api/fields", s.requireAuth(s.handleCreateField))
	mux.HandleFunc("PUT /api/fields/reorder", s.requireAuth(s.handleReorderFields))
	mux.HandleFunc("PUT /api/fields/{id}/options", s.requireAuth(s.handleUpdateFieldOptions))
	mux.HandleFunc("PUT /api/fields/{id}", s.requireAuth(s.handleUpdateField))
	mux.HandleFunc("DELETE /api/fields/{id}", s.requireAuth(s.handleDeleteField))
	mux.HandleFunc("POST /api/records", s.requireAuth(s.handleCreateRecord))
	mux.HandleFunc("PUT /api/records/{id}", s.requireAuth(s.handleUpdateRecord))
	mux.HandleFunc("DELETE /api/records/{id}", s.requireAuth(s.handleDeleteRecord))
	mux.HandleFunc("GET /api/export.csv", s.requireAuth(s.handleExportCSV))
	mux.HandleFunc("GET /api/backup.json", s.requireAuth(s.handleBackupJSON))
	mux.HandleFunc("GET /api/server-info", s.requireAuth(s.handleServerInfo))
	mux.HandleFunc("GET /api/events", s.requireAuth(s.handleEvents))

	// Embedded static files
	fileServer := http.FileServer(http.FS(webFS))
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		fileServer.ServeHTTP(w, r)
	}))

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
		sess, ok := s.store.ValidateSession(token)
		if !ok {
			writeUnauthorized(w)
			return
		}
		ctx := context.WithValue(r.Context(), sessionContextKey{}, sess)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	initialized := s.store.IsInitialized()
	resp := map[string]any{
		"initialized":   initialized,
		"authenticated": false,
		"appName":       s.store.AppName(),
	}
	if initialized {
		if sess, ok := s.store.ValidateSession(rawSessionToken(r)); ok {
			resp["authenticated"] = true
			resp["currentParty"] = partyInfoFromSession(sess)
			resp["parties"] = s.store.ListParties()
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	var body store.SetupInput
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawToken, party, err := s.store.SetupPasscode(body, auth.ClientIP(r))
	if err != nil {
		switch {
		case errors.Is(err, store.ErrAlreadyInitialized):
			writeError(w, http.StatusConflict, "A beállítás már korábban elkészült.")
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
		"currentParty":  party,
		"parties":       s.store.ListParties(),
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

	rawToken, party, err := s.store.Login(body.Passcode, ip)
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
		"currentParty":  party,
		"parties":       s.store.ListParties(),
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
		"parties": s.store.ListParties(),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"appName": updated,
	})
}

func (s *Server) handleUpdateParties(w http.ResponseWriter, r *http.Request) {
	var body store.UpdatePartiesInput
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	sess := sessionFromContext(r)
	passcodesChanged, err := s.store.UpdateParties(sess.PartyID, body)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrInvalidPasscode):
			writeError(w, http.StatusUnauthorized, "A jelenlegi jelszó hibás.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült menteni a felek és jelszavak beállításait.")
		}
		return
	}

	parties := s.store.ListParties()
	if passcodesChanged {
		auth.ClearSessionCookie(w, r)
		s.broker.Publish("auth_invalidated", map[string]any{
			"reason": "passcode_changed",
		})
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":               true,
			"reauthentication": true,
			"parties":          parties,
			"message":          "A jelszavak módosultak. Minden csatlakozott eszközön újra be kell jelentkezni.",
		})
		return
	}

	s.broker.Publish("settings_changed", map[string]any{
		"appName": s.store.AppName(),
		"parties": parties,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"reauthentication": false,
		"parties":          parties,
		"message":          "A felek nevei frissültek.",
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

	sess := sessionFromContext(r)
	if err := s.store.ChangePasscode(sess.PartyID, body.CurrentPasscode, body.NewPasscode); err != nil {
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
		"ok":               true,
		"reauthentication": true,
		"message":          "A jelszó módosult. Minden csatlakozott eszközön újra be kell jelentkezni.",
	})
}

func (s *Server) handleGetData(w http.ResponseWriter, r *http.Request) {
	sess := sessionFromContext(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"appName":      s.store.AppName(),
		"currentParty": partyInfoFromSession(sess),
		"parties":      s.store.ListParties(),
		"fields":       s.store.ListActiveFields(),
		"records":      s.store.ListRecords(),
		"trashCount":   s.store.TrashCount(),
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
	sess := sessionFromContext(r)
	rec, err := s.store.RestoreRecord(id, sess.PartyName)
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

func (s *Server) handleUpdateFieldOptions(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Options      []string          `json:"options"`
		RenameMap    map[string]string `json:"renameMap"`
		ClearRemoved bool              `json:"clearRemoved"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	field, migrated, err := s.store.UpdateFieldOptions(id, body.Options, body.RenameMap, body.ClearRemoved)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó mező nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani az oszlopokat.")
		}
		return
	}

	s.broker.Publish("fields_changed", map[string]any{"action": "options", "id": id})
	if migrated > 0 {
		s.broker.Publish("data_changed", map[string]any{"action": "migrate_options", "id": id})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"field":           field,
		"migratedRecords": migrated,
	})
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

	sess := sessionFromContext(r)
	rec, err := s.store.CreateRecord(body.Values, sess.PartyName)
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
		Values            map[string]any `json:"values"`
		ExpectedUpdatedAt string         `json:"expectedUpdatedAt"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	var expected *time.Time
	if strings.TrimSpace(body.ExpectedUpdatedAt) != "" {
		parsed, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(body.ExpectedUpdatedAt))
		if err != nil {
			writeError(w, http.StatusBadRequest, "Érvénytelen módosítási időbélyeg.")
			return
		}
		expected = &parsed
	}

	sess := sessionFromContext(r)
	rec, err := s.store.UpdateRecord(id, body.Values, sess.PartyName, expected)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó sor nem található.")
		case errors.Is(err, store.ErrConflict):
			payload := map[string]any{
				"error": "Ezt a sort közben a másik fél módosította. Kérjük, töltse be a friss adatokat a felülírás elkerülése érdekében.",
				"code":  "CONFLICT",
			}
			if latest, ok := s.store.GetRecord(id); ok {
				payload["latestRecord"] = latest
			}
			writeJSON(w, http.StatusConflict, payload)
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
	sess := sessionFromContext(r)
	deleted, err := s.store.SoftDeleteRecord(id, sess.PartyName)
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

func neutralizeCSVCell(s string, isNumber bool) string {
	if s == "" || isNumber {
		return s
	}
	switch s[0] {
	case '=', '+', '@', '\t', '\r', '-':
		return "'" + s
	default:
		return s
	}
}

func formatCSVValue(f store.Field, raw any) string {
	if raw == nil {
		if f.Type == store.FieldBoolean {
			return "Nem"
		}
		return ""
	}
	switch f.Type {
	case store.FieldBoolean:
		if b, ok := raw.(bool); ok && b {
			return "Igen"
		}
		return "Nem"
	case store.FieldNumber:
		var num float64
		switch v := raw.(type) {
		case float64:
			num = v
		case json.Number:
			n, err := v.Float64()
			if err != nil {
				return fmt.Sprint(raw)
			}
			num = n
		default:
			return neutralizeCSVCell(fmt.Sprint(raw), false)
		}
		formatted := strconv.FormatFloat(num, 'f', -1, 64)
		return strings.ReplaceAll(formatted, ".", ",")
	default:
		return neutralizeCSVCell(fmt.Sprint(raw), false)
	}
}

func sanitizeFilenameASCII(name string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(name) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if unicode.IsSpace(r) || r == '-' || r == '_' {
			if b.Len() > 0 {
				b.WriteByte('_')
			}
		}
	}
	res := strings.Trim(b.String(), "_")
	if res == "" {
		return "adatbazis"
	}
	return res
}

func (s *Server) handleExportCSV(w http.ResponseWriter, r *http.Request) {
	fields := s.store.ListActiveFields()
	records := s.store.ListRecords()

	var buf bytes.Buffer
	// Write UTF-8 BOM so Microsoft Excel renders Hungarian accented letters cleanly.
	buf.Write([]byte{0xEF, 0xBB, 0xBF})

	writer := csv.NewWriter(&buf)
	writer.Comma = ';'
	writer.UseCRLF = true

	header := make([]string, 0, len(fields)+4)
	for _, f := range fields {
		header = append(header, neutralizeCSVCell(f.Name, false))
	}
	header = append(header, "Létrehozta", "Létrehozás ideje", "Utoljára módosította", "Utolsó módosítás")
	if err := writer.Write(header); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
		return
	}

	for _, rec := range records {
		row := make([]string, 0, len(fields)+4)
		for _, f := range fields {
			row = append(row, formatCSVValue(f, rec.Values[f.ID]))
		}
		createdStr := ""
		if !rec.CreatedAt.IsZero() {
			createdStr = rec.CreatedAt.Local().Format("2006-01-02 15:04")
		}
		updatedStr := ""
		if !rec.UpdatedAt.IsZero() {
			updatedStr = rec.UpdatedAt.Local().Format("2006-01-02 15:04")
		}
		row = append(
			row,
			neutralizeCSVCell(rec.CreatedBy, false),
			createdStr,
			neutralizeCSVCell(rec.UpdatedBy, false),
			updatedStr,
		)
		if err := writer.Write(row); err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
			return
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
		return
	}

	appName := s.store.AppName()
	if appName == "" {
		appName = "adatbazis"
	}
	dateSuffix := time.Now().Format("2006-01-02")
	asciiName := fmt.Sprintf("%s_%s.csv", sanitizeFilenameASCII(appName), dateSuffix)
	utf8Name := fmt.Sprintf("%s_%s.csv", appName, dateSuffix)

	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", asciiName, url.PathEscape(utf8Name)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) handleBackupJSON(w http.ResponseWriter, r *http.Request) {
	payload := s.store.ExportFullBackup()
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(payload); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni a mentési fájlt.")
		return
	}

	appName := s.store.AppName()
	if appName == "" {
		appName = "adatbazis"
	}
	dateSuffix := time.Now().Format("2006-01-02")
	asciiName := fmt.Sprintf("%s_mentes_%s.json", sanitizeFilenameASCII(appName), dateSuffix)
	utf8Name := fmt.Sprintf("%s_mentes_%s.json", appName, dateSuffix)

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", asciiName, url.PathEscape(utf8Name)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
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
		"dailyBackupDir": s.store.DailyBackupDir(),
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
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	subID, ch := s.broker.Subscribe()
	defer s.broker.Unsubscribe(subID)

	// Send 2 KB comment padding so reverse proxies flush the initial event immediately.
	fmt.Fprintf(w, ":%s\n\nevent: connected\ndata: {\"ok\":true}\n\n", strings.Repeat(" ", 2048))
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
