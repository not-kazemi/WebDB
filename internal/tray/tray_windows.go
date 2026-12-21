//go:build windows

package tray

import (
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"unsafe"
)

const (
	wmDestroy     = 0x0002
	wmClose       = 0x0010
	wmCommand     = 0x0111
	wmUser        = 0x0400
	wmTrayIcon    = wmUser + 101
	wmLButtonDbl  = 0x0203
	wmRButtonUp   = 0x0205
	swHide        = 0
	swShow        = 5
	nimAdd        = 0x00000000
	nimModify     = 0x00000001
	nimDelete     = 0x00000002
	nifMessage    = 0x00000001
	nifIcon       = 0x00000002
	nifTip        = 0x00000004
	mfString      = 0x00000000
	mfSeparator   = 0x00000800
	tpmRightBtn   = 0x0002
	tpmBottomAlgn = 0x0020
	idiApp        = 32512
	ctrlCloseEv   = 2

	cmdOpenBrowser   = 1001
	cmdToggleConsole = 1002
	cmdExit          = 1003
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procRegisterClassEx     = user32.NewProc("RegisterClassExW")
	procCreateWindowEx      = user32.NewProc("CreateWindowExW")
	procDefWindowProc       = user32.NewProc("DefWindowProcW")
	procDestroyWindow       = user32.NewProc("DestroyWindow")
	procLoadIcon            = user32.NewProc("LoadIconW")
	procCreatePopupMenu     = user32.NewProc("CreatePopupMenu")
	procAppendMenu          = user32.NewProc("AppendMenuW")
	procDestroyMenu         = user32.NewProc("DestroyMenu")
	procTrackPopupMenu      = user32.NewProc("TrackPopupMenu")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	procPostMessage         = user32.NewProc("PostMessageW")
	procPostQuitMessage     = user32.NewProc("PostQuitMessage")
	procGetMessage          = user32.NewProc("GetMessageW")
	procTranslateMessage    = user32.NewProc("TranslateMessage")
	procDispatchMessage     = user32.NewProc("DispatchMessageW")
	procShowWindow          = user32.NewProc("ShowWindow")
	procIsWindowVisible     = user32.NewProc("IsWindowVisible")
	procGetCursorPos        = user32.NewProc("GetCursorPos")

	procShellNotifyIcon = shell32.NewProc("Shell_NotifyIconW")

	procGetModuleHandle      = kernel32.NewProc("GetModuleHandleW")
	procGetConsoleWindow     = kernel32.NewProc("GetConsoleWindow")
	procSetConsoleCtrlHandle = kernel32.NewProc("SetConsoleCtrlHandler")
)

type wndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

type notifyIconDataW struct {
	CbSize           uint32
	_                uint32
	HWnd             uintptr
	UID              uint32
	UFlags           uint32
	UCallbackMessage uint32
	_                uint32
	HIcon            uintptr
	SzTip            [128]uint16
	DwState          uint32
	DwStateMask      uint32
	SzInfo           [256]uint16
	UVersion         uint32
	SzInfoTitle      [64]uint16
	DwInfoFlags      uint32
	GuidItem         [16]byte
	HBalloonIcon     uintptr
}

type point struct {
	X int32
	Y int32
}

type msg struct {
	HWnd    uintptr
	Message uint32
	_       uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      point
	_       uint32
}

// Options configures system tray behavior and callbacks.
type Options struct {
	Title         string
	Port          int
	CloseToTray   bool
	OnOpenBrowser func()
	OnRequestExit func()
}

// Controller manages the Windows notification-area tray icon and console visibility.
type Controller struct {
	opts        Options
	closeToTray atomic.Bool
	hwnd        uintptr
	nid         notifyIconDataW
	stopOnce    sync.Once
	done        chan struct{}
}

var (
	activeMu   sync.RWMutex
	activeCtrl *Controller
)

func getConsoleHWND() uintptr {
	hwnd, _, _ := procGetConsoleWindow.Call()
	return hwnd
}

func consoleCtrlHandler(ctrlType uintptr) uintptr {
	if ctrlType == ctrlCloseEv {
		activeMu.RLock()
		c := activeCtrl
		activeMu.RUnlock()
		if c != nil && c.closeToTray.Load() {
			c.HideConsole()
			return 1 // handled: keep running in tray
		}
	}
	return 0
}

func trayWndProc(hwnd, message, wParam, lParam uintptr) uintptr {
	activeMu.RLock()
	c := activeCtrl
	activeMu.RUnlock()

	switch message {
	case wmTrayIcon:
		switch lParam {
		case wmLButtonDbl:
			if c != nil && c.opts.OnOpenBrowser != nil {
				go c.opts.OnOpenBrowser()
			}
			return 0
		case wmRButtonUp:
			if c != nil {
				c.showContextMenu()
			}
			return 0
		}
	case wmCommand:
		cmdID := wParam & 0xffff
		if c != nil {
			switch cmdID {
			case cmdOpenBrowser:
				if c.opts.OnOpenBrowser != nil {
					go c.opts.OnOpenBrowser()
				}
			case cmdToggleConsole:
				con := getConsoleHWND()
				if con != 0 {
					vis, _, _ := procIsWindowVisible.Call(con)
					if vis != 0 {
						c.HideConsole()
					} else {
						c.ShowConsole()
					}
				}
			case cmdExit:
				if c.opts.OnRequestExit != nil {
					go c.opts.OnRequestExit()
				}
			}
		}
		return 0
	case wmClose:
		_, _, _ = procDestroyWindow.Call(hwnd)
		return 0
	case wmDestroy:
		if c != nil {
			_, _, _ = procShellNotifyIcon.Call(nimDelete, uintptr(unsafe.Pointer(&c.nid)))
		}
		_, _, _ = procPostQuitMessage.Call(0)
		return 0
	}

	ret, _, _ := procDefWindowProc.Call(hwnd, message, wParam, lParam)
	return ret
}

func (c *Controller) showContextMenu() {
	hMenu, _, _ := procCreatePopupMenu.Call()
	if hMenu == 0 {
		return
	}
	defer procDestroyMenu.Call(hMenu)

	openText, _ := syscall.UTF16PtrFromString("Megnyitás böngészőben")
	toggleLabel := "Konzol elrejtése"
	if con := getConsoleHWND(); con != 0 {
		vis, _, _ := procIsWindowVisible.Call(con)
		if vis == 0 {
			toggleLabel = "Konzol megjelenítése"
		}
	}
	toggleText, _ := syscall.UTF16PtrFromString(toggleLabel)
	exitText, _ := syscall.UTF16PtrFromString("Biztonságos kilépés")

	_, _, _ = procAppendMenu.Call(hMenu, mfString, cmdOpenBrowser, uintptr(unsafe.Pointer(openText)))
	_, _, _ = procAppendMenu.Call(hMenu, mfString, cmdToggleConsole, uintptr(unsafe.Pointer(toggleText)))
	_, _, _ = procAppendMenu.Call(hMenu, mfSeparator, 0, 0)
	_, _, _ = procAppendMenu.Call(hMenu, mfString, cmdExit, uintptr(unsafe.Pointer(exitText)))

	var pt point
	_, _, _ = procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	_, _, _ = procSetForegroundWindow.Call(c.hwnd)
	_, _, _ = procTrackPopupMenu.Call(hMenu, tpmRightBtn|tpmBottomAlgn, uintptr(pt.X), uintptr(pt.Y), 0, c.hwnd, 0)
}

func copyTip(dst *[128]uint16, s string) {
	u, err := syscall.UTF16FromString(s)
	if err != nil {
		return
	}
	n := len(u)
	if n > len(dst) {
		n = len(dst)
		u[n-1] = 0
	}
	copy(dst[:], u[:n])
}

// Start registers the system tray icon on a dedicated OS thread.
func Start(opts Options) (*Controller, error) {
	c := &Controller{
		opts: opts,
		done: make(chan struct{}),
	}
	c.closeToTray.Store(opts.CloseToTray)

	activeMu.Lock()
	activeCtrl = c
	activeMu.Unlock()

	ready := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(c.done)

		hInst, _, _ := procGetModuleHandle.Call(0)
		className, _ := syscall.UTF16PtrFromString("WebDBTrayWindowClass")
		hIcon, _, _ := procLoadIcon.Call(hInst, uintptr(1))
		if hIcon == 0 {
			hIcon, _, _ = procLoadIcon.Call(0, uintptr(idiApp))
		}

		wc := wndClassExW{
			CbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
			LpfnWndProc:   syscall.NewCallback(trayWndProc),
			HInstance:     hInst,
			HIcon:         hIcon,
			LpszClassName: className,
			HIconSm:       hIcon,
		}
		atom, _, regErr := procRegisterClassEx.Call(uintptr(unsafe.Pointer(&wc)))
		if atom == 0 {
			ready <- fmt.Errorf("nem sikerült regisztrálni a tálca ablakosztályt: %v", regErr)
			return
		}

		winTitle, _ := syscall.UTF16PtrFromString("WebDB")
		hwnd, _, createErr := procCreateWindowEx.Call(
			0,
			uintptr(unsafe.Pointer(className)),
			uintptr(unsafe.Pointer(winTitle)),
			0,
			0, 0, 0, 0,
			0, 0, hInst, 0,
		)
		if hwnd == 0 {
			ready <- fmt.Errorf("nem sikerült létrehozni a tálca ablakot: %v", createErr)
			return
		}
		c.hwnd = hwnd

		tip := opts.Title
		if tip == "" {
			tip = fmt.Sprintf("WebDB (:%d)", opts.Port)
		}
		c.nid = notifyIconDataW{
			CbSize:           uint32(unsafe.Sizeof(notifyIconDataW{})),
			HWnd:             hwnd,
			UID:              1,
			UFlags:           nifMessage | nifIcon | nifTip,
			UCallbackMessage: wmTrayIcon,
			HIcon:            hIcon,
		}
		copyTip(&c.nid.SzTip, tip)
		_, _, _ = procShellNotifyIcon.Call(nimAdd, uintptr(unsafe.Pointer(&c.nid)))

		_, _, _ = procSetConsoleCtrlHandle.Call(syscall.NewCallback(consoleCtrlHandler), 1)
		ready <- nil

		var m msg
		for {
			r, _, _ := procGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
			if r == 0 || int32(r) == -1 {
				break
			}
			_, _, _ = procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
			_, _, _ = procDispatchMessage.Call(uintptr(unsafe.Pointer(&m)))
		}
	}()

	if err := <-ready; err != nil {
		return nil, err
	}
	return c, nil
}

// SetCloseToTray updates whether closing the console hides to tray instead of exiting.
func (c *Controller) SetCloseToTray(enabled bool) {
	if c != nil {
		c.closeToTray.Store(enabled)
	}
}

// HideConsole hides the attached console window.
func (c *Controller) HideConsole() {
	if con := getConsoleHWND(); con != 0 {
		_, _, _ = procShowWindow.Call(con, swHide)
	}
}

// ShowConsole shows the attached console window.
func (c *Controller) ShowConsole() {
	if con := getConsoleHWND(); con != 0 {
		_, _, _ = procShowWindow.Call(con, swShow)
		_, _, _ = procSetForegroundWindow.Call(con)
	}
}

// Stop removes the tray icon and terminates the tray message loop.
func (c *Controller) Stop() {
	if c == nil {
		return
	}
	c.stopOnce.Do(func() {
		if c.hwnd != 0 {
			_, _, _ = procPostMessage.Call(c.hwnd, wmClose, 0, 0)
			<-c.done
		}
		activeMu.Lock()
		if activeCtrl == c {
			activeCtrl = nil
		}
		activeMu.Unlock()
	})
}
