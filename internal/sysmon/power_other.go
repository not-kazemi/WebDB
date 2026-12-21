//go:build !windows

package sysmon

// SetPreventSleep is a no-op outside Windows.
func SetPreventSleep(enabled bool) error {
	return nil
}

// ApplyWindowsPowerPlan reports that Windows power plan changes only apply on Windows.
func ApplyWindowsPowerPlan() (string, error) {
	return "A Windows energiagazdálkodási beállítás csak Windows rendszeren érhető el.", nil
}
