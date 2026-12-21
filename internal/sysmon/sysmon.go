package sysmon

import (
	"fmt"
	"runtime"
	"time"
)

const (
	mb = uint64(1024 * 1024)

	diskCriticalBytes = 100 * mb
	diskWarnBytes     = 500 * mb
	diskWarnUsedPct   = 92.0
	ramWarnUsedPct    = 90.0
	appMemWarnBytes   = 512 * mb
)

// SystemWarning describes one actionable disk or resource warning.
type SystemWarning struct {
	Level   string `json:"level"` // "warn" | "critical"
	Code    string `json:"code"`
	Message string `json:"message"`
}

// HealthSnapshot summarizes disk, RAM, and Go process memory usage.
type HealthSnapshot struct {
	CheckedAt      string          `json:"checkedAt"`
	DiskPath       string          `json:"diskPath"`
	DiskTotalBytes uint64          `json:"diskTotalBytes"`
	DiskFreeBytes  uint64          `json:"diskFreeBytes"`
	DiskUsedPct    float64         `json:"diskUsedPct"`
	RAMTotalBytes  uint64          `json:"ramTotalBytes"`
	RAMFreeBytes   uint64          `json:"ramFreeBytes"`
	RAMUsedPct     float64         `json:"ramUsedPct"`
	AppHeapBytes   uint64          `json:"appHeapBytes"`
	AppSysBytes    uint64          `json:"appSysBytes"`
	Goroutines     int             `json:"goroutines"`
	Warnings       []SystemWarning `json:"warnings"`
}

// Collect samples disk, RAM, and Go runtime statistics for diskPath.
func Collect(diskPath string) HealthSnapshot {
	snap := HealthSnapshot{
		CheckedAt:  time.Now().UTC().Format(time.RFC3339),
		DiskPath:   diskPath,
		Goroutines: runtime.NumGoroutine(),
		Warnings:   []SystemWarning{},
	}

	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	snap.AppHeapBytes = ms.HeapAlloc
	snap.AppSysBytes = ms.Sys

	if total, free, err := readDiskSpace(diskPath); err == nil && total > 0 {
		snap.DiskTotalBytes = total
		snap.DiskFreeBytes = free
		if total >= free {
			snap.DiskUsedPct = float64(total-free) * 100 / float64(total)
		}
	}

	if total, free, err := readRAMStats(); err == nil && total > 0 {
		snap.RAMTotalBytes = total
		snap.RAMFreeBytes = free
		if total >= free {
			snap.RAMUsedPct = float64(total-free) * 100 / float64(total)
		}
	}

	snap.Warnings = evaluateWarnings(snap)
	return snap
}

func evaluateWarnings(snap HealthSnapshot) []SystemWarning {
	warnings := make([]SystemWarning, 0)

	if snap.DiskTotalBytes > 0 {
		freeMB := snap.DiskFreeBytes / mb
		if snap.DiskFreeBytes < diskCriticalBytes {
			warnings = append(warnings, SystemWarning{
				Level:   "critical",
				Code:    "DISK_CRITICAL",
				Message: fmt.Sprintf("Kritikusan kevés a szabad lemezterület (%d MB)! A mentések sikertelenek lehetnek.", freeMB),
			})
		} else if snap.DiskFreeBytes < diskWarnBytes || snap.DiskUsedPct >= diskWarnUsedPct {
			warnings = append(warnings, SystemWarning{
				Level:   "warn",
				Code:    "DISK_LOW",
				Message: fmt.Sprintf("Kevés a szabad lemezterület (%d MB szabad, %.1f%% foglalt).", freeMB, snap.DiskUsedPct),
			})
		}
	}

	if snap.RAMTotalBytes > 0 && snap.RAMUsedPct >= ramWarnUsedPct {
		warnings = append(warnings, SystemWarning{
			Level:   "warn",
			Code:    "RAM_HIGH",
			Message: fmt.Sprintf("Magas a rendszermemória-használat (%.1f%% foglalt).", snap.RAMUsedPct),
		})
	}

	if snap.AppHeapBytes >= appMemWarnBytes {
		warnings = append(warnings, SystemWarning{
			Level:   "warn",
			Code:    "APP_MEM_HIGH",
			Message: fmt.Sprintf("A WebDB magas memóriahasználattal fut (%d MB).", snap.AppHeapBytes/mb),
		})
	}

	return warnings
}
