package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"webdb/internal/auth"
	"webdb/internal/config"
	"webdb/internal/logging"
	"webdb/internal/realtime"
	"webdb/internal/store"
	"webdb/internal/sysmon"
	"webdb/internal/updater"
	"webdb/internal/version"
)

const (
	maxRequestBodyBytes = 2 << 20  // 2 MB
	maxImportJSONBytes  = 25 << 20 // 25 MB
	maxMigrationZipByte = 80 << 20 // 80 MB
	maxPreviewBodyBytes = 2 << 20  // 2 MB
)

type sessionContextKey struct{}
type requestIDContextKey struct{}
type deviceContextKey struct{}

type deviceInfo struct {
	Category string `json:"category"`
	Detail   string `json:"detail"`
}

func sessionFromContext(r *http.Request) store.Session {
	sess, _ := r.Context().Value(sessionContextKey{}).(store.Session)
	return sess
}

func requestIDFromContext(r *http.Request) string {
	id, _ := r.Context().Value(requestIDContextKey{}).(string)
	return id
}

func deviceFromContext(r *http.Request) deviceInfo {
	d, ok := r.Context().Value(deviceContextKey{}).(deviceInfo)
	if !ok {
		cat, det := logging.DetectDevice(r.UserAgent(), r.Header.Get("Sec-CH-UA-Mobile"))
		return deviceInfo{Category: cat, Detail: det}
	}
	return d
}

func partyInfoFromSession(sess store.Session) store.PartyInfo {
	role := sess.Role
	if role == "" {
		role = store.RoleEditor
	}
	return store.PartyInfo{
		ID:          sess.PartyID,
		Name:        sess.PartyName,
		Role:        role,
		HasPasscode: true,
	}
}

func serverTimeMeta() (utc string, tzName string, offsetMin int) {
	now := time.Now()
	name, offsetSec := now.Zone()
	if strings.TrimSpace(name) == "" {
		name = "LOCAL"
	}
	return now.UTC().Format(time.RFC3339), name, offsetSec / 60
}

// Options configures a WebDB HTTP Server with optional lifecycle callbacks and subsystems.
type Options struct {
	Store                 *store.Store
	Broker                *realtime.Broker
	WebFS                 fs.FS
	Port                  int
	Host                  string
	RequestedPort         int
	DataDir               string
	ConfigPath            string
	ExePath               string
	InstanceID            string
	Logger                *logging.Logger
	Updater               *updater.Manager
	HealthReport          store.HealthReport
	OnConfigChanged       func(config.AppConfig)
	OnRequestShutdown     func(reason string)
	OnRequestRestartPort  func(newPort int) error
	OnLaunchExtraInstance func() (int, error)
}

// Server handles HTTP API requests, SSE event streaming, realtime presence, and embedded static assets.
type Server struct {
	store                 *store.Store
	broker                *realtime.Broker
	presence              *realtime.PresenceTracker
	webFS                 fs.FS
	port                  int
	host                  string
	requestedPort         int
	dataDir               string
	configPath            string
	exePath               string
	instanceID            string
	logger                *logging.Logger
	updater               *updater.Manager
	startupHealth         store.HealthReport
	startedAt             time.Time
	limiter               *auth.RateLimiter
	draining              atomic.Bool
	healthMu              sync.RWMutex
	lastHealth            sysmon.HealthSnapshot
	onConfigChanged       func(config.AppConfig)
	onRequestShutdown     func(reason string)
	onRequestRestartPort  func(newPort int) error
	onLaunchExtraInstance func() (int, error)
	handler               http.Handler
}

// New creates a backward-compatible HTTP handler using default options.
func New(st *store.Store, broker *realtime.Broker, webFS fs.FS, port int, dataDir string) http.Handler {
	return NewServer(Options{
		Store:         st,
		Broker:        broker,
		WebFS:         webFS,
		Port:          port,
		RequestedPort: port,
		DataDir:       dataDir,
	}).Handler()
}

// NewServer constructs a full-featured WebDB Server with all v1.2.0 API routes and middlewares.
func NewServer(opts Options) *Server {
	reqPort := opts.RequestedPort
	if reqPort <= 0 {
		reqPort = opts.Port
	}
	cfgPath := opts.ConfigPath
	if cfgPath == "" && opts.DataDir != "" {
		cfgPath = filepath.Join(opts.DataDir, config.ConfigFileName)
	}
	s := &Server{
		store:                 opts.Store,
		broker:                opts.Broker,
		presence:              realtime.NewPresenceTracker(),
		webFS:                 opts.WebFS,
		port:                  opts.Port,
		host:                  opts.Host,
		requestedPort:         reqPort,
		dataDir:               opts.DataDir,
		configPath:            cfgPath,
		exePath:               opts.ExePath,
		instanceID:            opts.InstanceID,
		logger:                opts.Logger,
		updater:               opts.Updater,
		startupHealth:         opts.HealthReport,
		startedAt:             time.Now().UTC(),
		limiter:               auth.NewRateLimiter(),
		onConfigChanged:       opts.OnConfigChanged,
		onRequestShutdown:     opts.OnRequestShutdown,
		onRequestRestartPort:  opts.OnRequestRestartPort,
		onLaunchExtraInstance: opts.OnLaunchExtraInstance,
	}

	mux := http.NewServeMux()

	// Public routes
	mux.HandleFunc("GET /api/ping", s.handlePing)
	mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/setup", s.handleAuthSetup)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)

	// Authenticated read / session routes
	mux.HandleFunc("GET /api/data", s.requireAuth(s.handleGetData))
	mux.HandleFunc("GET /api/trash", s.requireAuth(s.handleGetTrash))
	mux.HandleFunc("GET /api/export.csv", s.requireAuth(s.handleExportCSV))
	mux.HandleFunc("GET /api/export.xlsx", s.requireAuth(s.handleExportXLSX))
	mux.HandleFunc("GET /api/backup.json", s.requireAuth(s.handleBackupJSON))
	mux.HandleFunc("GET /api/server-info", s.requireAuth(s.handleServerInfo))
	mux.HandleFunc("GET /api/events", s.requireAuth(s.handleEvents))
	mux.HandleFunc("GET /api/saved-filters", s.requireAuth(s.handleListSavedFilters))
	mux.HandleFunc("GET /api/presence", s.requireAuth(s.handleGetPresence))
	mux.HandleFunc("POST /api/presence/editing", s.requireAuth(s.handleSetEditing))
	mux.HandleFunc("GET /api/snapshots", s.requireAuth(s.handleListSnapshots))
	mux.HandleFunc("GET /api/snapshots/{name}", s.requireAuth(s.handleGetSnapshot))
	mux.HandleFunc("GET /api/snapshots/{name}/preview/{view}", s.requireAuth(s.handleGetSnapshotPreview))
	mux.HandleFunc("POST /api/snapshots/{name}/preview/{view}", s.requireAuth(s.handleSaveSnapshotPreview))
	mux.HandleFunc("GET /api/system/version", s.requireAuth(s.handleSystemVersion))
	mux.HandleFunc("GET /api/system/health", s.requireAuth(s.handleSystemHealth))
	mux.HandleFunc("GET /api/system/config", s.requireAuth(s.handleGetSystemConfig))
	mux.HandleFunc("GET /api/system/support-bundle.zip", s.requireAuth(s.handleSupportBundle))
	mux.HandleFunc("GET /api/logs", s.requireAuth(s.handleGetLogs))
	mux.HandleFunc("POST /api/logs/client", s.requireAuth(s.handleClientLog))

	// Write-protected routes (blocked for readonly role)
	mux.HandleFunc("PUT /api/settings/name", s.requireWrite(s.handleUpdateAppName))
	mux.HandleFunc("PUT /api/settings/parties", s.requireWrite(s.handleUpdateParties))
	mux.HandleFunc("POST /api/auth/change-passcode", s.requireWrite(s.handleChangePasscode))
	mux.HandleFunc("POST /api/trash/{id}/restore", s.requireWrite(s.handleRestoreTrash))
	mux.HandleFunc("POST /api/trash/changes/{id}/revert", s.requireWrite(s.handleRevertChange))
	mux.HandleFunc("DELETE /api/trash", s.requireWrite(s.handleEmptyTrash))
	mux.HandleFunc("POST /api/fields", s.requireWrite(s.handleCreateField))
	mux.HandleFunc("PUT /api/fields/reorder", s.requireWrite(s.handleReorderFields))
	mux.HandleFunc("PUT /api/fields/{id}/options", s.requireWrite(s.handleUpdateFieldOptions))
	mux.HandleFunc("PUT /api/fields/{id}/wip", s.requireWrite(s.handleUpdateFieldWipLimits))
	mux.HandleFunc("PUT /api/fields/{id}", s.requireWrite(s.handleUpdateField))
	mux.HandleFunc("DELETE /api/fields/{id}", s.requireWrite(s.handleDeleteField))
	mux.HandleFunc("POST /api/records/bulk-create", s.requireWrite(s.handleBulkCreateRecords))
	mux.HandleFunc("POST /api/records/bulk-update", s.requireWrite(s.handleBulkUpdateRecords))
	mux.HandleFunc("POST /api/records/bulk-delete", s.requireWrite(s.handleBulkDeleteRecords))
	mux.HandleFunc("POST /api/records/bulk-duplicate", s.requireWrite(s.handleBulkDuplicateRecords))
	mux.HandleFunc("POST /api/records/reorder", s.requireWrite(s.handleReorderRecords))
	mux.HandleFunc("POST /api/records", s.requireWrite(s.handleCreateRecord))
	mux.HandleFunc("PUT /api/records/{id}/ignore-duplicates", s.requireWrite(s.handleIgnoreDuplicates))
	mux.HandleFunc("PUT /api/records/{id}", s.requireWrite(s.handleUpdateRecord))
	mux.HandleFunc("DELETE /api/records/{id}", s.requireWrite(s.handleDeleteRecord))
	mux.HandleFunc("POST /api/saved-filters", s.requireWrite(s.handleSaveFilter))
	mux.HandleFunc("DELETE /api/saved-filters/{id}", s.requireWrite(s.handleDeleteSavedFilter))
	mux.HandleFunc("POST /api/import/json", s.requireWrite(s.handleImportJSON))
	mux.HandleFunc("POST /api/snapshots", s.requireWrite(s.handleCreateSnapshot))
	mux.HandleFunc("POST /api/snapshots/prune", s.requireWrite(s.handlePruneSnapshots))
	mux.HandleFunc("DELETE /api/snapshots/{name}", s.requireWrite(s.handleDeleteSnapshot))
	mux.HandleFunc("GET /api/migration/export", s.requireWrite(s.handleExportMigrationZip))
	mux.HandleFunc("POST /api/migration/import", s.requireWrite(s.handleImportMigrationZip))
	mux.HandleFunc("PUT /api/system/config", s.requireWrite(s.handleUpdateSystemConfig))
	mux.HandleFunc("POST /api/system/port", s.requireWrite(s.handleSwitchPort))
	mux.HandleFunc("PUT /api/system/data-dir", s.requireWrite(s.handleUpdateDataDir))
	mux.HandleFunc("POST /api/system/update", s.requireWrite(s.handleSystemUpdate))
	mux.HandleFunc("POST /api/system/power-plan", s.requireWrite(s.handleApplyPowerPlan))
	mux.HandleFunc("POST /api/system/shutdown", s.requireWrite(s.handleShutdown))
	mux.HandleFunc("POST /api/system/launch-instance", s.requireWrite(s.handleLaunchExtraInstance))

	// Embedded static files
	fileServer := http.FileServer(http.FS(opts.WebFS))
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		fileServer.ServeHTTP(w, r)
	}))

	s.handler = s.requestIDMiddleware(securityHeaders(s.drainingMiddleware(s.opTrackingAndLogMiddleware(mux))))
	return s
}

// Handler returns the root HTTP handler.
func (s *Server) Handler() http.Handler {
	return s.handler
}

// StartDraining marks the server as gracefully shutting down, rejecting new mutations with HTTP 503.
func (s *Server) StartDraining() {
	s.draining.Store(true)
}

// IsDraining reports whether the server is in soft-exit draining mode.
func (s *Server) IsDraining() bool {
	return s.draining.Load()
}

// UpdateSystemHealth stores the latest background disk/RAM health sample.
func (s *Server) UpdateSystemHealth(h sysmon.HealthSnapshot) {
	s.healthMu.Lock()
	s.lastHealth = h
	s.healthMu.Unlock()
}

func (s *Server) currentSystemHealth() sysmon.HealthSnapshot {
	s.healthMu.RLock()
	h := s.lastHealth
	s.healthMu.RUnlock()
	if h.CheckedAt == "" {
		h = sysmon.Collect(s.store.DataDir())
	}
	return h
}

func (s *Server) requestIDMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqID := logging.NewRequestID()
		w.Header().Set("X-Request-ID", reqID)
		ctx := context.WithValue(r.Context(), requestIDContextKey{}, reqID)
		cat, det := logging.DetectDevice(r.UserAgent(), r.Header.Get("Sec-CH-UA-Mobile"))
		ctx = context.WithValue(ctx, deviceContextKey{}, deviceInfo{Category: cat, Detail: det})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) drainingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.draining.Load() && strings.HasPrefix(r.URL.Path, "/api/") {
			if (r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodDelete) &&
				r.URL.Path != "/api/auth/logout" && r.URL.Path != "/api/presence/editing" {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"error": "A szerver biztonságos leállítás alatt áll, új módosítás nem indítható.",
					"code":  "SHUTTING_DOWN",
				})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (s *Server) opTrackingAndLogMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Never track long-lived SSE connections as in-flight ops or wrap Flusher.
		if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/events" {
			next.ServeHTTP(w, r)
			return
		}
		s.store.BeginOp()
		defer s.store.EndOp()

		start := time.Now()
		sr := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sr, r)

		if s.logger != nil && r.URL.Path != "/api/ping" && r.URL.Path != "/api/logs" {
			level := "info"
			action := "http_write"
			if r.Method == http.MethodGet || r.Method == http.MethodHead {
				action = "http_read"
			}
			if sr.status >= 500 {
				level = "error"
			} else if sr.status >= 400 {
				level = "warn"
			}
			dev := deviceFromContext(r)
			partyID := ""
			partyName := ""
			role := ""
			if sess, ok := s.store.ValidateSession(rawSessionToken(r)); ok {
				partyID = sess.PartyID
				partyName = sess.PartyName
				role = sess.Role
			}
			s.logger.Log(logging.LogEntry{
				Level:      level,
				RequestID:  requestIDFromContext(r),
				Method:     r.Method,
				Path:       r.URL.Path,
				Status:     sr.status,
				DurationMs: time.Since(start).Milliseconds(),
				PartyID:    partyID,
				PartyName:  partyName,
				Role:       role,
				ClientIP:   auth.ClientIP(r),
				DeviceType: dev.Category + " (" + dev.Detail + ")",
				UserAgent:  r.UserAgent(),
				Action:     action,
				Message:    fmt.Sprintf("%s %s -> %d", r.Method, r.URL.Path, sr.status),
			})
		}
	})
}

func (s *Server) logAudit(r *http.Request, level, action, targetID, message string, errObj error, extra map[string]any) {
	if s.logger == nil {
		return
	}
	sess := sessionFromContext(r)
	dev := deviceFromContext(r)
	errStr := ""
	if errObj != nil {
		errStr = errObj.Error()
	}
	s.logger.Log(logging.LogEntry{
		Level:      level,
		RequestID:  requestIDFromContext(r),
		Method:     r.Method,
		Path:       r.URL.Path,
		PartyID:    sess.PartyID,
		PartyName:  sess.PartyName,
		Role:       sess.Role,
		ClientIP:   auth.ClientIP(r),
		DeviceType: dev.Category + " (" + dev.Detail + ")",
		UserAgent:  r.UserAgent(),
		Action:     action,
		TargetID:   targetID,
		Message:    message,
		Error:      errStr,
		Extra:      extra,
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
	return decodeJSONLimit(w, r, dst, maxRequestBodyBytes)
}

func decodeJSONLimit(w http.ResponseWriter, r *http.Request, dst any, maxBytes int64) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	dec := json.NewDecoder(r.Body)
	dec.UseNumber()
	if err := dec.Decode(dst); err != nil {
		return errors.New("érvénytelen kérésformátum")
	}
	return nil
}

func readAllLimit(w http.ResponseWriter, r *http.Request, maxBytes int64) ([]byte, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	return io.ReadAll(r.Body)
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
		dev := deviceFromContext(r)
		s.store.TouchSessionActivity(token, auth.ClientIP(r), dev.Category, dev.Detail)
		ctx := context.WithValue(r.Context(), sessionContextKey{}, sess)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) requireWrite(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r)
		if sess.Role == store.RoleReadOnly {
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error": "Ez a fiók csak olvasható jogosultsággal rendelkezik — a módosítás nem engedélyezett.",
				"code":  "READ_ONLY_ROLE",
			})
			return
		}
		next(w, r)
	})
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

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	initialized := s.store.IsInitialized()
	utc, tzName, offsetMin := serverTimeMeta()
	dev := deviceFromContext(r)
	health := s.currentSystemHealth()

	resp := map[string]any{
		"initialized":        initialized,
		"authenticated":      false,
		"appName":            s.store.AppName(),
		"version":            version.Version,
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"port":               s.port,
		"requestedPort":      s.requestedPort,
		"portConflict":       s.requestedPort > 0 && s.requestedPort != s.port,
		"currentDevice":      dev,
		"systemWarnings":     health.Warnings,
		"draining":           s.draining.Load(),
		"isWindows":          runtime.GOOS == "windows",
	}
	if s.updater != nil {
		resp["update"] = s.updater.Cached()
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
	var body struct {
		store.SetupInput
		PreventSleep bool `json:"preventSleep"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawToken, party, err := s.store.SetupPasscode(body.SetupInput, auth.ClientIP(r))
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

	if body.PreventSleep && s.configPath != "" {
		cfg, _ := config.Load(s.configPath)
		cfg.PreventSleep = true
		if err := config.Save(s.configPath, cfg); err == nil && s.onConfigChanged != nil {
			s.onConfigChanged(cfg)
		}
	}

	dev := deviceFromContext(r)
	s.store.TouchSessionActivity(rawToken, auth.ClientIP(r), dev.Category, dev.Detail)
	auth.SetSessionCookie(w, r, rawToken, int(auth.SessionTTL.Seconds()))
	writeJSON(w, http.StatusCreated, map[string]any{
		"initialized":   true,
		"authenticated": true,
		"appName":       s.store.AppName(),
		"currentParty":  party,
		"parties":       s.store.ListParties(),
		"currentDevice": dev,
		"version":       version.Version,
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

	dev := deviceFromContext(r)
	rawToken, party, err := s.store.LoginWithDevice(body.Passcode, ip, dev.Category, dev.Detail)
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
		"currentDevice": dev,
		"version":       version.Version,
	})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	token := rawSessionToken(r)
	if sess, ok := s.store.ValidateSession(token); ok {
		s.presence.ClearSession(sess.ID)
		s.broker.Publish("presence_changed", map[string]any{"presence": s.presence.Snapshot()})
	}
	_ = s.store.Logout(token)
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

	s.logAudit(r, "info", "settings_rename", "", "Adatbázis neve módosítva: "+updated, nil, nil)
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
		s.logAudit(r, "warn", "settings_passcodes_changed", "", "Jelszavak módosítva — minden munkamenet érvénytelenítve", nil, nil)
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

	s.logAudit(r, "info", "settings_parties_renamed", "", "A felek nevei módosítva", nil, nil)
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
	s.logAudit(r, "warn", "auth_passcode_changed", sess.PartyID, "Jelszó módosítva", nil, nil)
	s.broker.Publish("auth_invalidated", map[string]any{
		"reason": "passcode_changed",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"reauthentication": true,
		"message":          "A jelszó módosult. Minden csatlakozott eszközön újra be kell jelentkezni.",
	})
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "A böngésző nem támogatja az élő szinkronizációt.")
		return
	}

	sess := sessionFromContext(r)
	dev := deviceFromContext(r)

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	subID, ch := s.broker.Subscribe()
	s.presence.RegisterOnline(subID, realtime.OnlineSession{
		SessionID:      sess.ID,
		PartyID:        sess.PartyID,
		PartyName:      sess.PartyName,
		Role:           sess.Role,
		DeviceCategory: dev.Category,
		DeviceDetail:   dev.Detail,
		ClientIP:       auth.ClientIP(r),
	})
	s.broker.PublishExcept(subID, "presence_changed", map[string]any{"presence": s.presence.Snapshot()})

	defer func() {
		s.presence.UnregisterOnline(subID)
		s.broker.Unsubscribe(subID)
		s.broker.Publish("presence_changed", map[string]any{"presence": s.presence.Snapshot()})
	}()

	utc, tzName, offsetMin := serverTimeMeta()
	initPayload, _ := json.Marshal(map[string]any{
		"ok":                 true,
		"version":            version.Version,
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"presence":           s.presence.Snapshot(),
		"draining":           s.draining.Load(),
	})

	// Send 2 KB comment padding so reverse proxies flush the initial event immediately.
	fmt.Fprintf(w, ":%s\n\nevent: connected\ndata: %s\n\n", strings.Repeat(" ", 2048), initPayload)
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

// Keep unused imports guard satisfied cleanly when building.
var (
	_ = bytes.Buffer{}
	_ = os.ErrNotExist
)
