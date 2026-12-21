//go:build windows

package sysmon

import (
	"fmt"
	"os/exec"
	"strings"
)

const (
	esContinuous       = uintptr(0x80000000)
	esSystemRequired   = uintptr(0x00000001)
	esAwayModeRequired = uintptr(0x00000040)
)

var procSetThreadExecutionState = kernel32.NewProc("SetThreadExecutionState")

// SetPreventSleep keeps the Windows host awake while WebDB is running when enabled is true.
func SetPreventSleep(enabled bool) error {
	flags := esContinuous
	if enabled {
		flags = esContinuous | esSystemRequired | esAwayModeRequired
	}
	r1, _, callErr := procSetThreadExecutionState.Call(flags)
	if r1 == 0 {
		return fmt.Errorf("nem sikerült módosítani az alvásgátlás állapotát: %v", callErr)
	}
	return nil
}

// ApplyWindowsPowerPlan configures AC standby and hibernate timeouts to 0 (never) via powercfg.
func ApplyWindowsPowerPlan() (string, error) {
	out1, err1 := exec.Command("powercfg", "/change", "standby-timeout-ac", "0").CombinedOutput()
	out2, err2 := exec.Command("powercfg", "/change", "hibernate-timeout-ac", "0").CombinedOutput()
	if err1 != nil || err2 != nil {
		msg := strings.TrimSpace(string(out1) + " " + string(out2))
		if msg == "" {
			if err1 != nil {
				msg = err1.Error()
			} else {
				msg = err2.Error()
			}
		}
		return "", fmt.Errorf("a Windows energiagazdálkodási módosításhoz rendszergazdai jogosultság lehet szükséges (%s)", msg)
	}
	return "A Windows alvó mód és hibernálás (hálózati tápláláson) sikeresen kikapcsolva.", nil
}
