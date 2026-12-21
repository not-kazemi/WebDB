package updater

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCheckNowAndFallbackDownloadURL(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name":     "v1.3.0",
			"html_url":     "https://github.com/not-kazemi/WebDB/releases/tag/v1.3.0",
			"body":         "Újdonságok",
			"published_at": "2026-12-22T10:00:00Z",
			"assets":       []any{},
		})
	}))
	defer ts.Close()

	mgr := NewManager("v1.2.0")
	mgr.SetAPIBaseURL(ts.URL)
	st := mgr.CheckNow(context.Background())
	if st.CheckError != "" {
		t.Fatalf("unexpected CheckError: %s", st.CheckError)
	}
	if !st.UpdateAvailable || st.IsNewest {
		t.Fatalf("expected UpdateAvailable=true, got %+v", st)
	}
	if !strings.Contains(st.DownloadURL, "/raw/v1.3.0/dist/WebDB.exe") {
		t.Fatalf("unexpected fallback DownloadURL: %s", st.DownloadURL)
	}

	mgrNew := NewManager("v1.3.0")
	mgrNew.SetAPIBaseURL(ts.URL)
	st2 := mgrNew.CheckNow(context.Background())
	if st2.UpdateAvailable || !st2.IsNewest {
		t.Fatalf("expected IsNewest=true, got %+v", st2)
	}
}

func TestDownloadAndSwapBinary(t *testing.T) {
	fakeExe := make([]byte, minExeSizeBytes+1024)
	fakeExe[0] = 'M'
	fakeExe[1] = 'Z'
	fakeExe[2] = 0x42

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/bad.exe" {
			_, _ = w.Write([]byte("not an exe"))
			return
		}
		_, _ = w.Write(fakeExe)
	}))
	defer ts.Close()

	dir := t.TempDir()
	target := filepath.Join(dir, "WebDB.exe")
	if err := os.WriteFile(target, []byte("OLD"), 0o755); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager("v1.2.0")
	if _, err := mgr.DownloadAndStage(context.Background(), ts.URL+"/bad.exe", target); err == nil {
		t.Fatal("expected error for invalid PE binary")
	}

	staged, err := mgr.DownloadAndStage(context.Background(), ts.URL+"/good.exe", target)
	if err != nil {
		t.Fatalf("DownloadAndStage failed: %v", err)
	}
	if err := SwapBinary(target, staged); err != nil {
		t.Fatalf("SwapBinary failed: %v", err)
	}

	got, err := os.ReadFile(target)
	if err != nil || len(got) != len(fakeExe) || got[0] != 'M' || got[1] != 'Z' {
		t.Fatalf("unexpected swapped binary: len=%d err=%v", len(got), err)
	}
	CleanupOldBinary(target)
	if _, err := os.Stat(target + ".old"); !os.IsNotExist(err) {
		t.Fatal("expected .old binary to be cleaned up")
	}
}
