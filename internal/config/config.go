package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// ConfigFileName is the JSON configuration file stored alongside the executable or data directory.
const ConfigFileName = "webdb_config.json"

// AppConfig holds persistent local server and logging configuration.
type AppConfig struct {
	DefaultPort         int    `json:"defaultPort"`
	CustomDataDir       string `json:"customDataDir,omitempty"`
	CloseToTray         bool   `json:"closeToTray"`
	PreventSleep        bool   `json:"preventSleep"`
	LogRetentionDays    int    `json:"logRetentionDays"`
	LogMaxMB            int    `json:"logMaxMb"`
	VerboseLogging      bool   `json:"verboseLogging"`
	MaxDailySnapshots   int    `json:"maxDailySnapshots"`
	MaxDailySnapshotsMB int    `json:"maxDailySnapshotsMb"`
}

// Default returns the default application configuration.
func Default() AppConfig {
	return AppConfig{
		DefaultPort:         8080,
		CloseToTray:         false,
		PreventSleep:        false,
		LogRetentionDays:    30,
		LogMaxMB:            20,
		VerboseLogging:      true,
		MaxDailySnapshots:   30,
		MaxDailySnapshotsMB: 50,
	}
}

// Normalize clamps out-of-range fields to safe defaults.
func Normalize(cfg AppConfig) AppConfig {
	def := Default()
	if cfg.DefaultPort < 1 || cfg.DefaultPort > 65535 {
		cfg.DefaultPort = def.DefaultPort
	}
	cfg.CustomDataDir = strings.TrimSpace(cfg.CustomDataDir)
	if cfg.LogRetentionDays < 1 {
		cfg.LogRetentionDays = def.LogRetentionDays
	} else if cfg.LogRetentionDays > 3650 {
		cfg.LogRetentionDays = 3650
	}
	if cfg.LogMaxMB < 1 {
		cfg.LogMaxMB = def.LogMaxMB
	} else if cfg.LogMaxMB > 1024 {
		cfg.LogMaxMB = 1024
	}
	if cfg.MaxDailySnapshots < 1 {
		cfg.MaxDailySnapshots = def.MaxDailySnapshots
	} else if cfg.MaxDailySnapshots > 365 {
		cfg.MaxDailySnapshots = 365
	}
	if cfg.MaxDailySnapshotsMB < 5 {
		cfg.MaxDailySnapshotsMB = def.MaxDailySnapshotsMB
	} else if cfg.MaxDailySnapshotsMB > 2048 {
		cfg.MaxDailySnapshotsMB = 2048
	}
	return cfg
}

// Load reads AppConfig from path. Missing or blank files return Default().
func Load(path string) (AppConfig, error) {
	cfg := Default()
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return cfg, nil
		}
		return cfg, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return cfg, nil
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return Default(), err
	}
	return Normalize(cfg), nil
}

// Save writes AppConfig atomically via a temporary file rename.
func Save(path string, cfg AppConfig) error {
	cfg = Normalize(cfg)
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')

	tmp, err := os.CreateTemp(dir, ".webdb_config_*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
