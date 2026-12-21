package logging

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestLoggerWriteQueryAndVerbose(t *testing.T) {
	dir := t.TempDir()
	lg, err := New(dir, 30, 10, false)
	if err != nil {
		t.Fatalf("New failed: %v", err)
	}

	lg.Log(LogEntry{Level: "info", Action: "http_read", Message: "skipped read"})
	lg.Log(LogEntry{Level: "info", Action: "record_create", PartyID: "party1", PartyName: "1. fél", Message: "Sor létrehozva", RequestID: NewRequestID()})
	lg.Log(LogEntry{Level: "error", Action: "http_write", PartyID: "party2", PartyName: "2. fél", Message: "Hiba történt", Error: "teszt"})

	entries, size, err := lg.Query("", "", "", 50)
	if err != nil {
		t.Fatalf("Query failed: %v", err)
	}
	if size == 0 {
		t.Fatal("expected non-zero log file size")
	}
	if len(entries) != 2 {
		t.Fatalf("expected 2 entries with verbose=false, got %d", len(entries))
	}
	if entries[0].Level != "error" {
		t.Errorf("expected newest-first error entry, got %+v", entries[0])
	}

	filtered, _, err := lg.Query("", "1. fél", "létrehozva", 50)
	if err != nil || len(filtered) != 1 {
		t.Fatalf("expected 1 filtered entry, got %d (err=%v)", len(filtered), err)
	}

	lg.UpdateSettings(30, 10, true)
	lg.Log(LogEntry{Level: "info", Action: "http_read", Message: "included read"})
	entries, _, _ = lg.Query("", "", "", 50)
	if len(entries) != 3 {
		t.Fatalf("expected 3 entries with verbose=true, got %d", len(entries))
	}
}

func TestLoggerPruningAndCrashReport(t *testing.T) {
	dir := t.TempDir()
	lg, err := New(dir, 7, 1, true)
	if err != nil {
		t.Fatalf("New failed: %v", err)
	}

	oldTS := time.Now().UTC().AddDate(0, 0, -20).Format(time.RFC3339Nano)
	lg.Log(LogEntry{TimestampUTC: oldTS, Level: "info", Message: "old entry"})
	lg.Log(LogEntry{Level: "warn", Message: "fresh entry"})
	lg.PruneNow()

	entries, _, err := lg.Query("", "", "", 50)
	if err != nil {
		t.Fatalf("Query failed: %v", err)
	}
	if len(entries) != 1 || entries[0].Message != "fresh entry" {
		t.Fatalf("expected only fresh entry after retention prune, got %+v", entries)
	}

	// Test MB cap pruning.
	lg.UpdateSettings(30, 1, true)
	big := strings.Repeat("x", 120*1024)
	for i := 0; i < 12; i++ {
		lg.Log(LogEntry{Level: "info", Message: big})
	}
	lg.PruneNow()
	fi, err := os.Stat(lg.LogPath())
	if err != nil {
		t.Fatalf("Stat failed: %v", err)
	}
	if fi.Size() > 1024*1024 {
		t.Fatalf("log exceeded 1MB cap: %d bytes", fi.Size())
	}

	path, report, err := WriteCrashReport(dir, "Indítási hiba", map[string]any{"port": 8080, "hiba": "foglalt"})
	if err != nil {
		t.Fatalf("WriteCrashReport failed: %v", err)
	}
	if !strings.Contains(report, "Indítási hiba") || !strings.Contains(report, "port: 8080") {
		t.Fatalf("unexpected crash report: %s", report)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("crash report file missing: %v", err)
	}
}

func TestDetectDevice(t *testing.T) {
	cat, det := DetectDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36", "")
	if cat != "PC" || det != "Windows · Chrome" {
		t.Errorf("got (%q, %q), want (PC, Windows · Chrome)", cat, det)
	}
	cat, det = DetectDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1", "?1")
	if cat != "Telefon" || det != "iOS · Safari" {
		t.Errorf("got (%q, %q), want (Telefon, iOS · Safari)", cat, det)
	}
	cat, det = DetectDevice("Mozilla/5.0 (Linux; Android 13; SM-T870) Chrome/120.0.0.0 Safari/537.36", "")
	if cat != "Tablet" || det != "Android · Chrome" {
		t.Errorf("got (%q, %q), want (Tablet, Android · Chrome)", cat, det)
	}
	cat, _ = DetectDevice("curl/8.0", "")
	if cat != "Egyéb" {
		t.Errorf("got %q, want Egyéb", cat)
	}
}
