package sysmon

import "testing"

func TestCollectAndWarnings(t *testing.T) {
	snap := Collect(t.TempDir())
	if snap.DiskTotalBytes == 0 {
		t.Fatal("expected non-zero DiskTotalBytes")
	}
	if snap.Goroutines <= 0 {
		t.Fatalf("expected positive Goroutines, got %d", snap.Goroutines)
	}

	low := evaluateWarnings(HealthSnapshot{
		DiskTotalBytes: 1000 * mb,
		DiskFreeBytes:  50 * mb,
		DiskUsedPct:    95,
		RAMTotalBytes:  1000 * mb,
		RAMFreeBytes:   50 * mb,
		RAMUsedPct:     95,
		AppHeapBytes:   600 * mb,
	})
	if len(low) != 3 {
		t.Fatalf("expected 3 warnings, got %+v", low)
	}
	if low[0].Level != "critical" || low[0].Code != "DISK_CRITICAL" {
		t.Errorf("unexpected disk warning: %+v", low[0])
	}
	if low[1].Code != "RAM_HIGH" || low[2].Code != "APP_MEM_HIGH" {
		t.Errorf("unexpected warnings: %+v", low)
	}
}
