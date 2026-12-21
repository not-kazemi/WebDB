package config

import (
	"path/filepath"
	"testing"
)

func TestConfigLoadSaveAndNormalize(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ConfigFileName)

	cfg, err := Load(path)
	if err != nil {
		t.Fatalf("Load missing file failed: %v", err)
	}
	if cfg.DefaultPort != 8080 || !cfg.VerboseLogging || cfg.LogRetentionDays != 30 {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}

	custom := AppConfig{
		DefaultPort:         99999,
		CustomDataDir:       "  /tmp/custom  ",
		CloseToTray:         true,
		PreventSleep:        true,
		LogRetentionDays:    0,
		LogMaxMB:            5000,
		VerboseLogging:      false,
		MaxDailySnapshots:   500,
		MaxDailySnapshotsMB: 1,
	}
	if err := Save(path, custom); err != nil {
		t.Fatalf("Save failed: %v", err)
	}

	loaded, err := Load(path)
	if err != nil {
		t.Fatalf("Load saved file failed: %v", err)
	}
	if loaded.DefaultPort != 8080 {
		t.Errorf("DefaultPort = %d, want 8080", loaded.DefaultPort)
	}
	if loaded.CustomDataDir != "/tmp/custom" {
		t.Errorf("CustomDataDir = %q, want /tmp/custom", loaded.CustomDataDir)
	}
	if !loaded.CloseToTray || !loaded.PreventSleep || loaded.VerboseLogging {
		t.Errorf("booleans mismatch: %+v", loaded)
	}
	if loaded.LogRetentionDays != 30 || loaded.LogMaxMB != 1024 {
		t.Errorf("log bounds mismatch: %+v", loaded)
	}
	if loaded.MaxDailySnapshots != 365 || loaded.MaxDailySnapshotsMB != 50 {
		t.Errorf("snapshot bounds mismatch: %+v", loaded)
	}
}
