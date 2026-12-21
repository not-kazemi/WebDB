package instance

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const lockFileName = "webdb.instance.json"

// Info identifies a running WebDB server instance for single-instance detection.
type Info struct {
	InstanceID string `json:"instanceId"`
	PID        int    `json:"pid"`
	Port       int    `json:"port"`
	Host       string `json:"host"`
	StartedAt  string `json:"startedAt"`
}

func lockPath(dataDir string) string {
	return filepath.Join(dataDir, lockFileName)
}

// CheckRunning returns the active instance metadata if another WebDB process responds on its /api/ping endpoint.
// Stale lock files are cleaned up automatically.
func CheckRunning(dataDir string) (Info, bool) {
	path := lockPath(dataDir)
	raw, err := os.ReadFile(path)
	if err != nil {
		return Info{}, false
	}
	var info Info
	if err := json.Unmarshal(raw, &info); err != nil || info.Port < 1 || info.Port > 65535 {
		_ = os.Remove(path)
		return Info{}, false
	}

	client := &http.Client{Timeout: 800 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", info.Port))
	if err != nil {
		_ = os.Remove(path)
		return Info{}, false
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_ = os.Remove(path)
		return Info{}, false
	}

	var ping struct {
		App        string `json:"app"`
		InstanceID string `json:"instanceId"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&ping); err != nil {
		_ = os.Remove(path)
		return Info{}, false
	}
	if !strings.EqualFold(ping.App, "webdb") {
		_ = os.Remove(path)
		return Info{}, false
	}
	if info.InstanceID != "" && ping.InstanceID != "" && info.InstanceID != ping.InstanceID {
		_ = os.Remove(path)
		return Info{}, false
	}
	return info, true
}

// Register writes the current instance's lock metadata atomically to dataDir.
func Register(dataDir string, info Info) error {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return err
	}
	if info.StartedAt == "" {
		info.StartedAt = time.Now().UTC().Format(time.RFC3339)
	}
	data, err := json.MarshalIndent(info, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dataDir, ".webdb_inst_*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, lockPath(dataDir))
}

// Unregister removes the lock file only if it still belongs to instanceID.
func Unregister(dataDir, instanceID string) {
	path := lockPath(dataDir)
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var info Info
	if err := json.Unmarshal(raw, &info); err != nil {
		return
	}
	if info.InstanceID == instanceID {
		_ = os.Remove(path)
	}
}
