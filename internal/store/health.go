package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// FileHealth describes the integrity check result of one JSON file.
type FileHealth struct {
	Name         string `json:"name"`
	Path         string `json:"path"`
	Exists       bool   `json:"exists"`
	Healthy      bool   `json:"healthy"`
	SizeBytes    int64  `json:"sizeBytes"`
	Error        string `json:"error,omitempty"`
	Repaired     bool   `json:"repaired,omitempty"`
	RepairedFrom string `json:"repairedFrom,omitempty"`
}

// HealthReport summarizes JSON health checks across the data directory.
type HealthReport struct {
	CheckedAt  string       `json:"checkedAt"`
	AllHealthy bool         `json:"allHealthy"`
	Files      []FileHealth `json:"files"`
	Warnings   []string     `json:"warnings"`
}

func validateJSONFile(name, path string) FileHealth {
	fh := FileHealth{Name: name, Path: path, Healthy: true}
	fi, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return fh
		}
		fh.Healthy = false
		fh.Error = err.Error()
		return fh
	}
	fh.Exists = true
	fh.SizeBytes = fi.Size()

	raw, err := os.ReadFile(path)
	if err != nil {
		fh.Healthy = false
		fh.Error = err.Error()
		return fh
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		fh.Healthy = false
		fh.Error = "üres JSON fájl"
		return fh
	}
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		fh.Healthy = false
		fh.Error = err.Error()
		return fh
	}
	return fh
}

// CheckJSONHealth validates all database, settings, backup, and snapshot JSON files in dataDir.
// When autoRepair is true and adatbazis.json is corrupt, it backs up the corrupt file and restores
// from the newest healthy daily snapshot if available.
func CheckJSONHealth(dataDir string, autoRepair bool) HealthReport {
	report := HealthReport{
		CheckedAt:  time.Now().UTC().Format(time.RFC3339),
		AllHealthy: true,
		Files:      []FileHealth{},
		Warnings:   []string{},
	}

	targets := []struct {
		name string
		path string
	}{
		{activeDBFileName, filepath.Join(dataDir, activeDBFileName)},
		{authConfigFileName, filepath.Join(dataDir, authConfigFileName)},
		{"webdb_config.json", filepath.Join(dataDir, "webdb_config.json")},
		{filepath.Join(backupDirName, trashFileName), filepath.Join(dataDir, backupDirName, trashFileName)},
		{filepath.Join(backupDirName, changesFileName), filepath.Join(dataDir, backupDirName, changesFileName)},
	}

	dailyDir := filepath.Join(dataDir, backupDirName, dailyBackupDirName)
	var healthySnapshots []string
	if entries, err := os.ReadDir(dailyDir); err == nil {
		var names []string
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") && !strings.HasSuffix(e.Name(), ".elozo") {
				names = append(names, e.Name())
			}
		}
		sort.Sort(sort.Reverse(sort.StringSlice(names)))
		for _, n := range names {
			p := filepath.Join(dailyDir, n)
			fh := validateJSONFile(filepath.Join(backupDirName, dailyBackupDirName, n), p)
			report.Files = append(report.Files, fh)
			if fh.Exists && fh.Healthy {
				healthySnapshots = append(healthySnapshots, p)
			} else if !fh.Healthy {
				report.AllHealthy = false
				report.Warnings = append(report.Warnings, fmt.Sprintf("Sérült pillanatkép: %s (%s)", n, fh.Error))
			}
		}
	}

	checkedMain := make([]FileHealth, 0, len(targets))
	for _, t := range targets {
		fh := validateJSONFile(t.name, t.path)
		if !fh.Healthy {
			if autoRepair && t.name == activeDBFileName && len(healthySnapshots) > 0 {
				if repairedFrom, err := tryRepairActiveDB(t.path, healthySnapshots); err == nil {
					fh.Healthy = true
					fh.Repaired = true
					fh.RepairedFrom = repairedFrom
					fh.Error = ""
					report.Warnings = append(report.Warnings, fmt.Sprintf("A sérült %s automatikusan helyre lett állítva innen: %s", activeDBFileName, repairedFrom))
				}
			}
			if !fh.Healthy {
				report.AllHealthy = false
				report.Warnings = append(report.Warnings, fmt.Sprintf("Sérült JSON fájl: %s (%s)", t.name, fh.Error))
			}
		}
		checkedMain = append(checkedMain, fh)
	}

	report.Files = append(checkedMain, report.Files...)
	return report
}

func tryRepairActiveDB(dbPath string, healthySnapshots []string) (string, error) {
	ts := time.Now().Format("20060102_150405")
	corruptBackup := fmt.Sprintf("%s.corrupt_%s", dbPath, ts)
	_ = os.Rename(dbPath, corruptBackup)

	for _, snapPath := range healthySnapshots {
		raw, err := os.ReadFile(snapPath)
		if err != nil {
			continue
		}
		var snap DailySnapshot
		if err := json.Unmarshal(raw, &snap); err != nil {
			continue
		}
		db := ActiveDatabase{
			SchemaVersion: currentSchemaVersion,
			Fields:        snap.Fields,
			Records:       snap.Records,
		}
		if db.Fields == nil {
			db.Fields = []Field{}
		}
		if db.Records == nil {
			db.Records = []Record{}
		}
		if err := writeJSONAtomic(dbPath, &db); err != nil {
			return "", err
		}
		return filepath.Base(snapPath), nil
	}
	return "", fmt.Errorf("nem található érvényes biztonsági pillanatkép a helyreállításhoz")
}
