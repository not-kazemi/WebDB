package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"webdb/internal/config"
	"webdb/internal/instance"
	"webdb/internal/logging"
	"webdb/internal/realtime"
	"webdb/internal/server"
	"webdb/internal/store"
	"webdb/internal/sysmon"
	"webdb/internal/tray"
	"webdb/internal/updater"
	"webdb/internal/version"
)

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envPortOrDefault(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	p, err := strconv.Atoi(v)
	if err != nil || p < 1 || p > 65535 {
		return fallback
	}
	return p
}

func resolveExeInfo() (exePath, exeDir string) {
	p, err := os.Executable()
	if err == nil && !strings.Contains(p, "go-build") {
		return p, filepath.Dir(p)
	}
	cwd, err := os.Getwd()
	if err != nil {
		return "", "."
	}
	return "", cwd
}

func openBrowser(url string) {
	if runtime.GOOS != "windows" {
		return
	}
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

func warningSignature(ws []sysmon.SystemWarning) string {
	if len(ws) == 0 {
		return ""
	}
	parts := make([]string, 0, len(ws))
	for _, w := range ws {
		parts = append(parts, w.Level+":"+w.Code)
	}
	return strings.Join(parts, ",")
}

func handleFatalError(logDir, title string, details map[string]any, interactive bool) {
	if logDir == "" {
		_, exeDir := resolveExeInfo()
		logDir = filepath.Join(exeDir, "logs")
	}
	logPath, reportText, writeErr := logging.WriteCrashReport(logDir, title, details)

	fmt.Fprintln(os.Stderr, "")
	fmt.Fprintln(os.Stderr, "============================================================")
	fmt.Fprintf(os.Stderr, "  HIBA: %s\n", title)
	fmt.Fprintln(os.Stderr, "============================================================")
	if errVal, ok := details["hiba"]; ok {
		fmt.Fprintf(os.Stderr, "  Részlet: %v\n", errVal)
	}
	if writeErr == nil {
		fmt.Fprintf(os.Stderr, "  Részletes hibanapló mentve ide:\n    %s\n", logPath)
	} else {
		fmt.Fprintf(os.Stderr, "  (A hibanapló fájlba írása nem sikerült: %v)\n", writeErr)
	}

	if interactive {
		fmt.Fprintln(os.Stderr, "")
		fmt.Fprint(os.Stderr, "  [M] Teljes napló másolása vágólapra  |  [Enter] Kilépés: ")
		scanner := bufio.NewScanner(os.Stdin)
		if scanner.Scan() {
			choice := strings.ToUpper(strings.TrimSpace(scanner.Text()))
			if choice == "M" {
				if err := copyToClipboard(reportText); err == nil {
					fmt.Fprintln(os.Stderr, "  A teljes hibanapló a vágólapra került.")
				} else {
					fmt.Fprintf(os.Stderr, "  Nem sikerült vágólapra másolni: %v\n", err)
				}
				fmt.Fprint(os.Stderr, "  Nyomjon Enter-t a kilépéshez...")
				_ = scanner.Scan()
			}
		}
	}
	os.Exit(1)
}

func bindPortWithFallback(host string, requested int, waitForRelease bool) (ln net.Listener, actualPort int, conflict bool, err error) {
	if waitForRelease {
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			if l, e := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(requested))); e == nil {
				return l, requested, false, nil
			}
			time.Sleep(250 * time.Millisecond)
		}
	} else {
		if l, e := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(requested))); e == nil {
			return l, requested, false, nil
		}
	}

	// Scan next 100 ports before falling back to ephemeral :0.
	start := requested + 1
	if start < 1024 || start > 65500 {
		start = 8081
	}
	for p := start; p < start+100 && p <= 65535; p++ {
		if l, e := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(p))); e == nil {
			return l, p, true, nil
		}
	}
	l, e := net.Listen("tcp", net.JoinHostPort(host, "0"))
	if e != nil {
		return nil, 0, true, e
	}
	addr := l.Addr().(*net.TCPAddr)
	return l, addr.Port, true, nil
}

func findFreePort(preferred int) (int, error) {
	start := preferred
	if start < 1024 || start > 65500 {
		start = 8081
	}
	for p := start; p < start+100 && p <= 65535; p++ {
		if l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
			_ = l.Close()
			return p, nil
		}
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	p := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return p, nil
}

func printBanner(port, requestedPort int, portConflict bool, host string, st *store.Store, health store.HealthReport) {
	localURL := fmt.Sprintf("http://localhost:%d", port)
	lanURLs, tsURLs := server.DiscoverAddresses(port)
	title := st.AppName()
	if title == "" {
		title = "Adatbázis szerver"
	}

	fmt.Println("============================================================")
	fmt.Printf("  %s  (%s)\n", title, version.Version)
	fmt.Println("============================================================")
	if portConflict {
		fmt.Printf("  FIGYELEM: A(z) %d port foglalt volt, automatikus váltás: %d\n", requestedPort, port)
	}
	fmt.Printf("  Figyelő cím:          %s:%d\n", host, port)
	fmt.Printf("  Helyi megnyitás:      %s\n", localURL)

	if len(lanURLs) > 0 {
		fmt.Println("  Helyi Wi-Fi / LAN címek:")
		for _, u := range lanURLs {
			fmt.Printf("    -> %s\n", u)
		}
	} else {
		fmt.Println("  Helyi Wi-Fi / LAN cím: nem észlelhető aktív helyi hálózat")
	}

	if len(tsURLs) > 0 {
		fmt.Println("  Tailscale távoli címek:")
		for _, u := range tsURLs {
			fmt.Printf("    -> %s\n", u)
		}
	}

	fmt.Printf("  Adatbázis mappa:      %s\n", st.DataDir())
	fmt.Printf("  Biztonsági mentések:  %s\n", st.BackupDir())
	fmt.Printf("  Napi pillanatképek:   %s\n", st.DailyBackupDir())
	if !health.AllHealthy {
		fmt.Printf("  JSON állapot:         FIGYELEM (%d észrevétel — lásd a felületen)\n", len(health.Warnings))
	} else {
		fmt.Println("  JSON állapot:         Rendben")
	}
	if !st.IsInitialized() {
		fmt.Println("  Állapot:              Első indítás — nyissa meg a böngészőt a beállításhoz!")
	} else {
		fmt.Println("  Állapot:              Fut és fogadja a csatlakozásokat")
	}
	fmt.Println("  Leállítás:            Ctrl+C (vagy az ablak bezárása / tálca menü)")
	fmt.Println("============================================================")
}

func main() {
	exePath, exeDir := resolveExeInfo()
	logDir := filepath.Join(exeDir, "logs")
	interactive := false

	defer func() {
		if r := recover(); r != nil {
			handleFatalError(logDir, "Váratlan belső hiba (panic)", map[string]any{
				"verzio": version.Version,
				"hiba":   fmt.Sprint(r),
				"os":     runtime.GOOS + "/" + runtime.GOARCH,
				"stack":  string(debug.Stack()),
			}, interactive)
		}
	}()

	portFlag := flag.Int("port", envPortOrDefault("WEBDB_PORT", 8080), "HTTP port (alapértelmezett: 8080)")
	hostFlag := flag.String("host", envOrDefault("WEBDB_HOST", "0.0.0.0"), "Figyelő hálózati cím (alapértelmezett: 0.0.0.0)")
	dataDirFlag := flag.String("data-dir", "", "Az adatbázis és biztonsági mentések mappája")
	noBrowser := flag.Bool("no-browser", false, "Ne nyissa meg automatikusan a böngészőt indításkor")
	resetPasscode := flag.Bool("reset-passcode", false, "Jelszavak visszaállítása az adatok és biztonsági mentések megtartásával")
	allowMultiple := flag.Bool("allow-multiple", false, "Második példány indításának engedélyezése akkor is, ha már fut egy")
	waitPID := flag.Int("wait-pid", 0, "Várakozás egy előző folyamat port-felszabadítására")
	flag.Parse()

	interactive = !*noBrowser && runtime.GOOS == "windows"

	setFlags := make(map[string]bool)
	flag.Visit(func(f *flag.Flag) {
		setFlags[f.Name] = true
	})

	configPath := filepath.Join(exeDir, config.ConfigFileName)
	cfg, cfgErr := config.Load(configPath)
	if cfgErr != nil {
		fmt.Fprintf(os.Stderr, "Figyelmeztetés: a konfigurációs fájl (%s) olvashatatlan, alapértelmezett beállítások használva: %v\n", configPath, cfgErr)
		cfg = config.Default()
	}

	resolvedDataDir := exeDir
	if envDir := strings.TrimSpace(os.Getenv("WEBDB_DATA_DIR")); envDir != "" {
		resolvedDataDir = envDir
	} else if cfg.CustomDataDir != "" {
		resolvedDataDir = cfg.CustomDataDir
	}
	if setFlags["data-dir"] && strings.TrimSpace(*dataDirFlag) != "" {
		resolvedDataDir = *dataDirFlag
	}
	absDataDir, err := filepath.Abs(resolvedDataDir)
	if err == nil {
		resolvedDataDir = absDataDir
	}
	logDir = filepath.Join(resolvedDataDir, "logs")

	requestedPort := cfg.DefaultPort
	if strings.TrimSpace(os.Getenv("WEBDB_PORT")) != "" {
		requestedPort = envPortOrDefault("WEBDB_PORT", requestedPort)
	}
	if setFlags["port"] {
		requestedPort = *portFlag
	}

	if exePath != "" {
		updater.CleanupOldBinary(exePath)
	}

	logger, _ := logging.New(logDir, cfg.LogRetentionDays, cfg.LogMaxMB, cfg.VerboseLogging)
	logger.Log(logging.LogEntry{
		Level:   "info",
		Action:  "startup",
		Message: fmt.Sprintf("WebDB indítása (%s, %s/%s)", version.Version, runtime.GOOS, runtime.GOARCH),
		Extra: map[string]any{
			"requestedPort": requestedPort,
			"dataDir":       resolvedDataDir,
			"allowMultiple": *allowMultiple,
		},
	})

	// Single-instance check before binding or mutating state.
	if !*allowMultiple && !*resetPasscode && *waitPID <= 0 {
		if existing, running := instance.CheckRunning(resolvedDataDir); running {
			url := fmt.Sprintf("http://localhost:%d/?alreadyRunning=1", existing.Port)
			fmt.Println("============================================================")
			fmt.Printf("  A WebDB már fut ezen a gépen! (Port: %d, PID: %d)\n", existing.Port, existing.PID)
			fmt.Printf("  Megnyitás: %s\n", url)
			fmt.Println("  Ha valóban új példányt szeretne: indítsa a --allow-multiple kapcsolóval.")
			fmt.Println("============================================================")
			logger.Log(logging.LogEntry{
				Level:   "info",
				Action:  "already_running",
				Message: fmt.Sprintf("A WebDB már fut a(z) %d porton (PID: %d)", existing.Port, existing.PID),
			})
			if !*noBrowser {
				openBrowser(url)
			}
			return
		}
	}

	// Pre-launch JSON file health check (with automatic recovery from newest healthy daily snapshot).
	healthReport := store.CheckJSONHealth(resolvedDataDir, true)
	if !healthReport.AllHealthy {
		logger.Log(logging.LogEntry{
			Level:   "warn",
			Action:  "json_health_startup",
			Message: "JSON egészségellenőrzés észrevételeket talált indításkor",
			Extra:   map[string]any{"warnings": healthReport.Warnings},
		})
	}

	st, err := store.Open(resolvedDataDir)
	if err != nil {
		handleFatalError(logDir, "Hiba az adatbázis megnyitásakor", map[string]any{
			"verzio":  version.Version,
			"dataDir": resolvedDataDir,
			"hiba":    err.Error(),
		}, interactive)
	}
	st.SetSnapshotLimits(cfg.MaxDailySnapshots, cfg.MaxDailySnapshotsMB)

	if *resetPasscode {
		if err := st.ResetPasscodes(); err != nil {
			handleFatalError(logDir, "Nem sikerült visszaállítani a jelszavakat", map[string]any{
				"verzio":  version.Version,
				"dataDir": resolvedDataDir,
				"hiba":    err.Error(),
			}, interactive)
		}
		fmt.Println("============================================================")
		fmt.Println("  A jelszavak sikeresen visszaálltak!")
		fmt.Println("  Minden adat, mező és biztonsági mentés érintetlen maradt.")
		fmt.Println("  Indítsa el a programot normál módon az új jelszó beállításához.")
		fmt.Println("============================================================")
		return
	}

	webFS, err := WebFS()
	if err != nil {
		handleFatalError(logDir, "Hiba a beágyazott felület betöltésekor", map[string]any{
			"verzio": version.Version,
			"hiba":   err.Error(),
		}, interactive)
	}

	ln, actualPort, portConflict, err := bindPortWithFallback(*hostFlag, requestedPort, *waitPID > 0)
	if err != nil {
		handleFatalError(logDir, "Nem sikerült szabad portot lefoglalni", map[string]any{
			"verzio":        version.Version,
			"requestedPort": requestedPort,
			"host":          *hostFlag,
			"hiba":          err.Error(),
		}, interactive)
	}

	instanceID := logging.NewRequestID()
	_ = instance.Register(st.DataDir(), instance.Info{
		InstanceID: instanceID,
		PID:        os.Getpid(),
		Port:       actualPort,
		Host:       *hostFlag,
		StartedAt:  time.Now().UTC().Format(time.RFC3339),
	})
	defer instance.Unregister(st.DataDir(), instanceID)

	_ = sysmon.SetPreventSleep(cfg.PreventSleep)
	defer sysmon.SetPreventSleep(false)

	broker := realtime.NewBroker()
	upd := updater.NewManager(version.Version)

	shutdownCh := make(chan string, 2)
	var shutdownOnce sync.Once
	triggerShutdown := func(reason string) {
		shutdownOnce.Do(func() {
			shutdownCh <- reason
		})
	}

	var trayCtrl *tray.Controller

	srv := server.NewServer(server.Options{
		Store:         st,
		Broker:        broker,
		WebFS:         webFS,
		Port:          actualPort,
		Host:          *hostFlag,
		RequestedPort: requestedPort,
		DataDir:       st.DataDir(),
		ConfigPath:    configPath,
		ExePath:       exePath,
		InstanceID:    instanceID,
		Logger:        logger,
		Updater:       upd,
		HealthReport:  healthReport,
		OnConfigChanged: func(next config.AppConfig) {
			_ = sysmon.SetPreventSleep(next.PreventSleep)
			if trayCtrl != nil {
				trayCtrl.SetCloseToTray(next.CloseToTray)
			}
		},
		OnRequestShutdown: triggerShutdown,
		OnRequestRestartPort: func(newPort int) error {
			if exePath == "" {
				return errors.New("nem található futtatható programfájl az újraindításhoz")
			}
			cmd := exec.Command(exePath, "--port", strconv.Itoa(newPort), "--data-dir", st.DataDir(), "--wait-pid", strconv.Itoa(os.Getpid()))
			cmd.Dir = filepath.Dir(exePath)
			if err := cmd.Start(); err != nil {
				return err
			}
			go func() {
				time.Sleep(300 * time.Millisecond)
				triggerShutdown("port_switch")
			}()
			return nil
		},
		OnLaunchExtraInstance: func() (int, error) {
			if exePath == "" {
				return 0, errors.New("nem található futtatható programfájl")
			}
			freePort, err := findFreePort(actualPort + 1)
			if err != nil {
				return 0, err
			}
			cmd := exec.Command(exePath, "--allow-multiple", "--port", strconv.Itoa(freePort), "--data-dir", st.DataDir(), "--no-browser")
			cmd.Dir = filepath.Dir(exePath)
			if err := cmd.Start(); err != nil {
				return 0, err
			}
			return freePort, nil
		},
	})

	if tc, err := tray.Start(tray.Options{
		Title:       fmt.Sprintf("WebDB (:%d)", actualPort),
		Port:        actualPort,
		CloseToTray: cfg.CloseToTray,
		OnOpenBrowser: func() {
			openBrowser(fmt.Sprintf("http://localhost:%d", actualPort))
		},
		OnRequestExit: func() {
			triggerShutdown("tray")
		},
	}); err == nil {
		trayCtrl = tc
		defer trayCtrl.Stop()
	}

	httpSrv := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		WriteTimeout:      0, // Keeps Server-Sent Events (SSE) streams alive indefinitely.
	}

	printBanner(actualPort, requestedPort, portConflict, *hostFlag, st, healthReport)

	if !*noBrowser {
		openURL := fmt.Sprintf("http://localhost:%d", actualPort)
		if portConflict {
			openURL = fmt.Sprintf("%s/?portFallback=1&requestedPort=%d&activePort=%d", openURL, requestedPort, actualPort)
		}
		openBrowser(openURL)
	}

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()

	// Async startup & periodic version check against GitHub Releases.
	go func() {
		check := func() {
			ctx, cancel := context.WithTimeout(bgCtx, 10*time.Second)
			defer cancel()
			status := upd.CheckNow(ctx)
			if status.UpdateAvailable {
				logger.Log(logging.LogEntry{
					Level:   "info",
					Action:  "update_available",
					Message: fmt.Sprintf("Új verzió érhető el: %s (jelenlegi: %s)", status.LatestVersion, status.CurrentVersion),
				})
				broker.Publish("update_available", map[string]any{"update": status})
			}
		}
		check()
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-bgCtx.Done():
				return
			case <-ticker.C:
				check()
			}
		}
	}()

	// Background disk/RAM monitor every 10 seconds.
	go func() {
		prevSig := ""
		sample := func() {
			snap := sysmon.Collect(st.DataDir())
			srv.UpdateSystemHealth(snap)
			sig := warningSignature(snap.Warnings)
			if sig != prevSig {
				prevSig = sig
				if len(snap.Warnings) > 0 {
					logger.Log(logging.LogEntry{
						Level:   "warn",
						Action:  "system_warning",
						Message: snap.Warnings[0].Message,
						Extra:   map[string]any{"warnings": snap.Warnings},
					})
				}
				broker.Publish("system_warning", map[string]any{"warnings": snap.Warnings, "resources": snap})
			}
		}
		sample()
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-bgCtx.Done():
				return
			case <-ticker.C:
				sample()
			}
		}
	}()

	errCh := make(chan error, 1)
	go func() {
		errCh <- httpSrv.Serve(ln)
	}()

	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	warnAfter := 120 * time.Second
	if raw := strings.TrimSpace(os.Getenv("WEBDB_SOFT_EXIT_WARN_SEC")); raw != "" {
		if sec, err := strconv.Atoi(raw); err == nil && sec > 0 {
			warnAfter = time.Duration(sec) * time.Second
		}
	}

	var reason string
	select {
	case sig := <-sigCh:
		reason = sig.String()
	case reason = <-shutdownCh:
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			handleFatalError(logDir, "Szerver futási hiba", map[string]any{
				"verzio": version.Version,
				"port":   actualPort,
				"hiba":   err.Error(),
			}, interactive)
		}
		return
	}

	// Soft-exit graceful drain: reject new mutations, wait for active read/write ops, warn if delayed.
	srv.StartDraining()
	fmt.Printf("\nBiztonságos leállítás folyamatban (%s) — futó műveletek befejezése...\n", reason)
	logger.Log(logging.LogEntry{
		Level:   "info",
		Action:  "soft_exit_start",
		Message: "Biztonságos leállítás (soft exit) elindítva: " + reason,
		Extra:   map[string]any{"activeOps": st.ActiveOps()},
	})
	broker.Publish("server_shutting_down", map[string]any{
		"reason":    reason,
		"activeOps": st.ActiveOps(),
	})

	drainCtx, drainCancel := context.WithCancel(context.Background())
	defer drainCancel()
	drainDone := make(chan error, 1)
	go func() {
		drainDone <- st.WaitOpsDone(drainCtx)
	}()

	warnTimer := time.NewTimer(warnAfter)
	defer warnTimer.Stop()

drainLoop:
	for {
		select {
		case <-drainDone:
			break drainLoop
		case <-warnTimer.C:
			ops := st.ActiveOps()
			msg := fmt.Sprintf("Figyelem: %d olvasási/írási művelet még nem fejeződött be. Nyomjon újra Ctrl+C-t a kényszerített leállításhoz.", ops)
			fmt.Println("  " + msg)
			logger.Log(logging.LogEntry{
				Level:   "warn",
				Action:  "soft_exit_delayed",
				Message: msg,
				Extra:   map[string]any{"activeOps": ops},
			})
			broker.Publish("server_shutting_down", map[string]any{
				"reason":    reason,
				"activeOps": ops,
				"delayed":   true,
				"message":   msg,
			})
		case <-sigCh:
			fmt.Println("  Kényszerített leállítás...")
			drainCancel()
			break drainLoop
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(ctx)
	logger.Log(logging.LogEntry{
		Level:   "info",
		Action:  "shutdown_complete",
		Message: "A szerver biztonságosan leállt.",
	})
	fmt.Println("A szerver biztonságosan leállt.")
}
