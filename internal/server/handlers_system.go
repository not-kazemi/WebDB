package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"webdb/internal/config"
	"webdb/internal/store"
	"webdb/internal/sysmon"
	"webdb/internal/updater"
	"webdb/internal/version"
)

func (s *Server) handlePing(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"app":        "webdb",
		"version":    version.Version,
		"instanceId": s.instanceID,
		"port":       s.port,
		"draining":   s.draining.Load(),
	})
}

func (s *Server) handleServerInfo(w http.ResponseWriter, r *http.Request) {
	lanURLs, tailscaleURLs := DiscoverAddresses(s.port)
	utc, tzName, offsetMin := serverTimeMeta()
	writeJSON(w, http.StatusOK, map[string]any{
		"port":               s.port,
		"requestedPort":      s.requestedPort,
		"portConflict":       s.requestedPort > 0 && s.requestedPort != s.port,
		"localUrl":           fmt.Sprintf("http://localhost:%d", s.port),
		"lanUrls":            lanURLs,
		"tailscaleUrls":      tailscaleURLs,
		"dataDir":            s.store.DataDir(),
		"backupDir":          s.store.BackupDir(),
		"dailyBackupDir":     s.store.DailyBackupDir(),
		"activeSessions":     s.store.ActiveSessionCount(),
		"version":            version.Version,
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"activeOps":          s.store.ActiveOps(),
		"uptimeSec":          int64(time.Since(s.startedAt).Seconds()),
		"isWindows":          runtime.GOOS == "windows",
	})
}

func (s *Server) handleSystemVersion(w http.ResponseWriter, r *http.Request) {
	if s.updater == nil {
		writeJSON(w, http.StatusOK, updater.Status{
			CurrentVersion: version.Version,
			IsNewest:       true,
			CanAutoUpdate:  runtime.GOOS == "windows",
		})
		return
	}
	if r.URL.Query().Get("refresh") == "1" {
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		writeJSON(w, http.StatusOK, s.updater.CheckNow(ctx))
		return
	}
	writeJSON(w, http.StatusOK, s.updater.Cached())
}

func (s *Server) handleSystemUpdate(w http.ResponseWriter, r *http.Request) {
	if s.updater == nil {
		writeError(w, http.StatusBadRequest, "A frissítő modul nem érhető el.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	status := s.updater.CheckNow(ctx)
	cancel()

	if status.CheckError != "" {
		writeError(w, http.StatusBadGateway, status.CheckError)
		return
	}
	if !status.UpdateAvailable {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"updated": false,
			"status":  status,
			"message": "Már a legfrissebb verzió fut.",
		})
		return
	}
	if runtime.GOOS != "windows" || s.exePath == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"error":       "Az automatikus csere csak a futó Windows WebDB.exe programban érhető el. Töltse le kézzel a legújabb verziót.",
			"downloadUrl": status.DownloadURL,
			"releaseUrl":  status.ReleaseURL,
		})
		return
	}

	dlCtx, dlCancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer dlCancel()
	stagedPath, err := s.updater.DownloadAndStage(dlCtx, status.DownloadURL, s.exePath)
	if err != nil {
		s.logAudit(r, "error", "system_update_download", "", "Frissítés letöltése sikertelen", err, nil)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if err := updater.SwapBinary(s.exePath, stagedPath); err != nil {
		s.logAudit(r, "error", "system_update_swap", "", "Frissítés aktiválása sikertelen", err, nil)
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.logAudit(r, "info", "system_update", status.LatestVersion, "Frissítés letöltve és aktiválva, újraindítás folyamatban", nil, nil)

	// Spawn the updated binary waiting for this PID to release the port.
	cmd := exec.Command(s.exePath, "--port", strconv.Itoa(s.port), "--data-dir", s.store.DataDir(), "--wait-pid", strconv.Itoa(os.Getpid()))
	cmd.Dir = filepath.Dir(s.exePath)
	if err := cmd.Start(); err != nil {
		s.logAudit(r, "warn", "system_update_relaunch", "", "Automatikus újraindítás sikertelen, kézi indítás szükséges", err, nil)
	}

	if s.onRequestShutdown != nil {
		go func() {
			time.Sleep(400 * time.Millisecond)
			s.onRequestShutdown("update")
		}()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"updated":       true,
		"latestVersion": status.LatestVersion,
		"message":       "A frissítés elkészült! A WebDB automatikusan újraindul.",
	})
}

func (s *Server) handleSystemHealth(w http.ResponseWriter, r *http.Request) {
	live := sysmon.Collect(s.store.DataDir())
	s.UpdateSystemHealth(live)
	jsonHealth := store.CheckJSONHealth(s.store.DataDir(), false)
	utc, tzName, offsetMin := serverTimeMeta()
	writeJSON(w, http.StatusOK, map[string]any{
		"version":            version.Version,
		"resources":          live,
		"jsonHealth":         jsonHealth,
		"startupHealth":      s.startupHealth,
		"activeOps":          s.store.ActiveOps(),
		"draining":           s.draining.Load(),
		"uptimeSec":          int64(time.Since(s.startedAt).Seconds()),
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"port":               s.port,
		"requestedPort":      s.requestedPort,
		"portConflict":       s.requestedPort > 0 && s.requestedPort != s.port,
	})
}

func (s *Server) handleGetSystemConfig(w http.ResponseWriter, r *http.Request) {
	cfg := config.Default()
	if s.configPath != "" {
		if loaded, err := config.Load(s.configPath); err == nil {
			cfg = loaded
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"config":     cfg,
		"dataDir":    s.store.DataDir(),
		"configPath": s.configPath,
		"exePath":    s.exePath,
		"isWindows":  runtime.GOOS == "windows",
	})
}

func (s *Server) handleUpdateSystemConfig(w http.ResponseWriter, r *http.Request) {
	var body config.AppConfig
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cfg := config.Normalize(body)
	if s.configPath != "" {
		if err := config.Save(s.configPath, cfg); err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a konfigurációt.")
			return
		}
	}
	s.store.SetSnapshotLimits(cfg.MaxDailySnapshots, cfg.MaxDailySnapshotsMB)
	if s.logger != nil {
		s.logger.UpdateSettings(cfg.LogRetentionDays, cfg.LogMaxMB, cfg.VerboseLogging)
	}
	if s.onConfigChanged != nil {
		s.onConfigChanged(cfg)
	}
	s.logAudit(r, "info", "config_update", "", "Rendszerbeállítások frissítve", nil, nil)
	writeJSON(w, http.StatusOK, map[string]any{"config": cfg})
}

func findFreeLocalPort(preferred int) (int, error) {
	start := preferred
	if start < 1024 || start > 65500 {
		start = 8081
	}
	for p := start; p < start+100 && p <= 65535; p++ {
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			_ = ln.Close()
			return p, nil
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	addr := ln.Addr().(*net.TCPAddr)
	_ = ln.Close()
	return addr.Port, nil
}

func (s *Server) handleSwitchPort(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Port          int  `json:"port"`
		Auto          bool `json:"auto"`
		SaveAsDefault bool `json:"saveAsDefault"`
		SwitchNow     bool `json:"switchNow"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	targetPort := body.Port
	if body.Auto || targetPort == 0 {
		p, err := findFreeLocalPort(s.port + 1)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült szabad portot találni.")
			return
		}
		targetPort = p
	}
	if targetPort < 1 || targetPort > 65535 {
		writeError(w, http.StatusBadRequest, "A port száma 1 és 65535 között lehet.")
		return
	}
	if targetPort != s.port {
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", targetPort))
		if err != nil {
			writeError(w, http.StatusConflict, fmt.Sprintf("A(z) %d port már foglalt.", targetPort))
			return
		}
		_ = ln.Close()
	}

	if body.SaveAsDefault && s.configPath != "" {
		cfg, _ := config.Load(s.configPath)
		cfg.DefaultPort = targetPort
		if err := config.Save(s.configPath, cfg); err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült menteni az alapértelmezett portot.")
			return
		}
	}

	switched := false
	if body.SwitchNow && targetPort != s.port && s.onRequestRestartPort != nil {
		if err := s.onRequestRestartPort(targetPort); err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült átváltani az új portra: "+err.Error())
			return
		}
		switched = true
	}

	s.logAudit(r, "info", "port_update", strconv.Itoa(targetPort), "Portbeállítás módosítva", nil, map[string]any{
		"saveAsDefault": body.SaveAsDefault,
		"switchNow":     body.SwitchNow,
		"switched":      switched,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"port":     targetPort,
		"url":      fmt.Sprintf("http://localhost:%d", targetPort),
		"switched": switched,
	})
}

func (s *Server) handleUpdateDataDir(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DataDir      string `json:"dataDir"`
		CopyExisting bool   `json:"copyExisting"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.DataDir) == "" {
		writeError(w, http.StatusBadRequest, "Adja meg az új adatmappa elérési útját.")
		return
	}
	if err := s.store.SetDataDir(body.DataDir, body.CopyExisting); err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani az adatmappát: "+err.Error())
		return
	}
	if s.configPath != "" {
		cfg, _ := config.Load(s.configPath)
		cfg.CustomDataDir = s.store.DataDir()
		_ = config.Save(s.configPath, cfg)
	}
	s.logAudit(r, "warn", "data_dir_change", "", "Adatmappa módosítva: "+s.store.DataDir(), nil, map[string]any{"copyExisting": body.CopyExisting})
	s.broker.Publish("fields_changed", map[string]any{"action": "data_dir_change"})
	s.broker.Publish("data_changed", map[string]any{"action": "data_dir_change"})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"dataDir":        s.store.DataDir(),
		"backupDir":      s.store.BackupDir(),
		"dailyBackupDir": s.store.DailyBackupDir(),
	})
}

func (s *Server) handleApplyPowerPlan(w http.ResponseWriter, r *http.Request) {
	msg, err := sysmon.ApplyWindowsPowerPlan()
	if err != nil {
		s.logAudit(r, "warn", "power_plan_failed", "", "Windows energiabeállítás sikertelen", err, nil)
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if s.configPath != "" {
		cfg, _ := config.Load(s.configPath)
		cfg.PreventSleep = true
		_ = config.Save(s.configPath, cfg)
		if s.onConfigChanged != nil {
			s.onConfigChanged(cfg)
		}
	}
	s.logAudit(r, "info", "power_plan_applied", "", msg, nil, nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": msg})
}

func (s *Server) handleShutdown(w http.ResponseWriter, r *http.Request) {
	s.logAudit(r, "warn", "server_shutdown_request", "", "Felhasználó által kezdeményezett biztonságos leállítás", nil, nil)
	if s.onRequestShutdown != nil {
		go func() {
			time.Sleep(200 * time.Millisecond)
			s.onRequestShutdown("user")
		}()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"draining": true,
		"message":  "Biztonságos leállítás elindítva — a futó műveletek befejeződéséig várunk.",
	})
}

func (s *Server) handleLaunchExtraInstance(w http.ResponseWriter, r *http.Request) {
	if s.onLaunchExtraInstance == nil {
		writeError(w, http.StatusBadRequest, "Új példány indítása ebben a környezetben nem támogatott.")
		return
	}
	port, err := s.onLaunchExtraInstance()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elindítani az új példányt: "+err.Error())
		return
	}
	s.logAudit(r, "warn", "extra_instance_launched", strconv.Itoa(port), "Extra WebDB példány elindítva", nil, nil)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":   true,
		"port": port,
		"url":  fmt.Sprintf("http://localhost:%d", port),
	})
}

func (s *Server) handleGetLogs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 {
		limit = 200
	}
	entries, sizeBytes, err := s.logger.Query(q.Get("level"), q.Get("party"), q.Get("search"), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült beolvasni a naplót.")
		return
	}
	cfg := config.Default()
	if s.configPath != "" {
		if loaded, err := config.Load(s.configPath); err == nil {
			cfg = loaded
		}
	}
	logDir := ""
	if s.logger != nil {
		logDir = s.logger.LogDir()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"entries":   entries,
		"sizeBytes": sizeBytes,
		"logDir":    logDir,
		"settings": map[string]any{
			"logRetentionDays": cfg.LogRetentionDays,
			"logMaxMb":         cfg.LogMaxMB,
			"verboseLogging":   cfg.VerboseLogging,
		},
	})
}

func (s *Server) handleClientLog(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Level   string         `json:"level"`
		Action  string         `json:"action"`
		Message string         `json:"message"`
		Error   string         `json:"error"`
		Extra   map[string]any `json:"extra"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	lvl := strings.ToLower(strings.TrimSpace(body.Level))
	if lvl != "debug" && lvl != "info" && lvl != "warn" && lvl != "error" {
		lvl = "info"
	}
	if strings.TrimSpace(body.Message) == "" {
		body.Message = "Kliens naplóbejegyzés"
	}
	action := strings.TrimSpace(body.Action)
	if action == "" {
		action = "client_event"
	}
	var errObj error
	if strings.TrimSpace(body.Error) != "" {
		errObj = errors.New(body.Error)
	}
	s.logAudit(r, lvl, action, "", body.Message, errObj, body.Extra)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleSupportBundle(w http.ResponseWriter, r *http.Request) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	addJSON := func(name string, v any) {
		b, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return
		}
		if fw, err := zw.Create(name); err == nil {
			_, _ = fw.Write(append(b, '\n'))
		}
	}

	utc, tzName, offsetMin := serverTimeMeta()
	cfg := config.Default()
	if s.configPath != "" {
		if loaded, err := config.Load(s.configPath); err == nil {
			cfg = loaded
		}
	}

	addJSON("system_info.json", map[string]any{
		"version":            version.Version,
		"os":                 runtime.GOOS,
		"arch":               runtime.GOARCH,
		"goVersion":          runtime.Version(),
		"numCPU":             runtime.NumCPU(),
		"port":               s.port,
		"requestedPort":      s.requestedPort,
		"dataDir":            s.store.DataDir(),
		"uptimeSec":          int64(time.Since(s.startedAt).Seconds()),
		"activeOps":          s.store.ActiveOps(),
		"activeSessions":     s.store.ActiveSessionCount(),
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"resources":          sysmon.Collect(s.store.DataDir()),
	})
	addJSON("json_health.json", store.CheckJSONHealth(s.store.DataDir(), false))
	addJSON("startup_health.json", s.startupHealth)
	addJSON("schema_summary.json", map[string]any{
		"appName":      s.store.AppName(),
		"fieldCount":   len(s.store.ListActiveFields()),
		"recordCount":  len(s.store.ListRecords()),
		"trashCount":   s.store.TrashCount(),
		"changesCount": len(s.store.ListChanges()),
		"fields":       s.store.ListActiveFields(),
	})
	addJSON("config_summary.json", cfg)

	// Include all log files from logDir (never include beallitasok.json or hashes).
	if s.logger != nil {
		logDir := s.logger.LogDir()
		if entries, err := os.ReadDir(logDir); err == nil {
			for _, e := range entries {
				if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".log") {
					continue
				}
				if data, err := os.ReadFile(filepath.Join(logDir, e.Name())); err == nil {
					if fw, err := zw.Create("logs/" + e.Name()); err == nil {
						_, _ = fw.Write(data)
					}
				}
			}
		}
	}

	if err := zw.Close(); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni a támogatási csomagot.")
		return
	}
	filename := fmt.Sprintf("webdb_tamogatas_%s.zip", time.Now().Format("2006-01-02_15-04"))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}
