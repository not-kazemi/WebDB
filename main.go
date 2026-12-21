package main

import (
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
	"strconv"
	"strings"
	"syscall"
	"time"

	"webdb/internal/realtime"
	"webdb/internal/server"
	"webdb/internal/store"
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

func defaultDataDir() string {
	if envDir := strings.TrimSpace(os.Getenv("WEBDB_DATA_DIR")); envDir != "" {
		return envDir
	}
	exePath, err := os.Executable()
	if err == nil && !strings.Contains(exePath, "go-build") {
		return filepath.Dir(exePath)
	}
	cwd, err := os.Getwd()
	if err != nil {
		return "."
	}
	return cwd
}

func openBrowser(url string) {
	if runtime.GOOS != "windows" {
		return
	}
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

func printBanner(port int, host string, st *store.Store) {
	localURL := fmt.Sprintf("http://localhost:%d", port)
	lanURLs, tsURLs := server.DiscoverAddresses(port)
	title := st.AppName()
	if title == "" {
		title = "Adatbázis szerver"
	}

	fmt.Println("============================================================")
	fmt.Printf("  %s\n", title)
	fmt.Println("============================================================")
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
	if !st.IsInitialized() {
		fmt.Println("  Állapot:              Első indítás — nyissa meg a böngészőt a név és a jelszavak beállításához!")
	} else {
		fmt.Println("  Állapot:              Fut és fogadja a csatlakozásokat")
	}
	fmt.Println("  Leállítás:            Ctrl+C (vagy az ablak bezárása)")
	fmt.Println("============================================================")
}

func main() {
	port := flag.Int("port", envPortOrDefault("WEBDB_PORT", 8080), "HTTP port (alapértelmezett: 8080)")
	host := flag.String("host", envOrDefault("WEBDB_HOST", "0.0.0.0"), "Figyelő hálózati cím (alapértelmezett: 0.0.0.0)")
	dataDir := flag.String("data-dir", defaultDataDir(), "Az adatbázis és biztonsági mentések mappája")
	noBrowser := flag.Bool("no-browser", false, "Ne nyissa meg automatikusan a böngészőt indításkor")
	resetPasscode := flag.Bool("reset-passcode", false, "Jelszavak visszaállítása az adatok és biztonsági mentések megtartásával")
	flag.Parse()

	st, err := store.Open(*dataDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Hiba az adatbázis megnyitásakor: %v\n", err)
		os.Exit(1)
	}

	if *resetPasscode {
		if err := st.ResetPasscodes(); err != nil {
			fmt.Fprintf(os.Stderr, "Nem sikerült visszaállítani a jelszavakat: %v\n", err)
			os.Exit(1)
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
		fmt.Fprintf(os.Stderr, "Hiba a beágyazott felület betöltésekor: %v\n", err)
		os.Exit(1)
	}

	broker := realtime.NewBroker()
	handler := server.New(st, broker, webFS, *port, st.DataDir())

	addr := net.JoinHostPort(*host, strconv.Itoa(*port))
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Nem sikerült elindítani a szervert a(z) %s címen: %v\n", addr, err)
		fmt.Fprintf(os.Stderr, "Lehet, hogy már fut egy másik példány vagy más program használja a(z) %d portot.\n", *port)
		os.Exit(1)
	}

	srv := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		WriteTimeout:      0, // Keeps Server-Sent Events (SSE) streams alive indefinitely.
	}

	printBanner(*port, *host, st)

	if !*noBrowser {
		openBrowser(fmt.Sprintf("http://localhost:%d", *port))
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- srv.Serve(ln)
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		fmt.Printf("\nLeállítás folyamatban (%s)...\n", sig.String())
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		fmt.Println("A szerver biztonságosan leállt.")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			fmt.Fprintf(os.Stderr, "Szerver hiba: %v\n", err)
			os.Exit(1)
		}
	}
}
