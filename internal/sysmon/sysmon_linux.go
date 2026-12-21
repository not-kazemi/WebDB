//go:build !windows

package sysmon

import (
	"bufio"
	"os"
	"strconv"
	"strings"
	"syscall"
)

func readDiskSpace(path string) (total uint64, free uint64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	bsize := uint64(st.Bsize)
	return st.Blocks * bsize, st.Bavail * bsize, nil
}

func readRAMStats() (total uint64, free uint64, err error) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()

	var memTotalKB, memAvailKB, memFreeKB uint64
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		val, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			memTotalKB = val
		case "MemAvailable:":
			memAvailKB = val
		case "MemFree:":
			memFreeKB = val
		}
	}
	if err := scanner.Err(); err != nil {
		return 0, 0, err
	}
	avail := memAvailKB
	if avail == 0 {
		avail = memFreeKB
	}
	return memTotalKB * 1024, avail * 1024, nil
}
