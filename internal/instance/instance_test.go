package instance

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestCheckRunningRegisterAndUnregister(t *testing.T) {
	dir := t.TempDir()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ping" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"app":        "webdb",
				"instanceId": "inst_123",
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer ts.Close()

	_, portStr, _ := net.SplitHostPort(ts.Listener.Addr().String())
	var port int
	for _, ch := range portStr {
		port = port*10 + int(ch-'0')
	}

	if err := Register(dir, Info{InstanceID: "inst_123", PID: os.Getpid(), Port: port, Host: "127.0.0.1"}); err != nil {
		t.Fatalf("Register failed: %v", err)
	}

	got, running := CheckRunning(dir)
	if !running || got.InstanceID != "inst_123" || got.Port != port {
		t.Fatalf("expected running instance inst_123, got running=%v info=%+v", running, got)
	}

	Unregister(dir, "other_id")
	if _, err := os.Stat(filepath.Join(dir, lockFileName)); err != nil {
		t.Fatal("Unregister should not delete another instance's lock")
	}

	Unregister(dir, "inst_123")
	if _, err := os.Stat(filepath.Join(dir, lockFileName)); !os.IsNotExist(err) {
		t.Fatal("expected lock file to be deleted")
	}

	// Stale port should be cleaned automatically.
	if err := Register(dir, Info{InstanceID: "inst_stale", PID: 1, Port: 1, Host: "127.0.0.1"}); err != nil {
		t.Fatal(err)
	}
	if _, running := CheckRunning(dir); running {
		t.Fatal("expected stale lock to report not running")
	}
	if _, err := os.Stat(filepath.Join(dir, lockFileName)); !os.IsNotExist(err) {
		t.Fatal("expected stale lock file to be removed")
	}
}
