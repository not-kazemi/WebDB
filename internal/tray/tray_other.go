//go:build !windows

package tray

// Options configures system tray behavior and callbacks.
type Options struct {
	Title         string
	Port          int
	CloseToTray   bool
	OnOpenBrowser func()
	OnRequestExit func()
}

// Controller is a no-op tray controller on non-Windows platforms.
type Controller struct {
	closeToTray bool
}

// Start returns a no-op tray controller outside Windows.
func Start(opts Options) (*Controller, error) {
	return &Controller{closeToTray: opts.CloseToTray}, nil
}

// SetCloseToTray updates the close-to-tray flag.
func (c *Controller) SetCloseToTray(enabled bool) {
	if c != nil {
		c.closeToTray = enabled
	}
}

// HideConsole is a no-op outside Windows.
func (c *Controller) HideConsole() {}

// ShowConsole is a no-op outside Windows.
func (c *Controller) ShowConsole() {}

// Stop is a no-op outside Windows.
func (c *Controller) Stop() {}
