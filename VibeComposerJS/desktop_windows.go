//go:build !bindings

package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	wailswindows "github.com/wailsapp/wails/v2/pkg/options/windows"
	"golang.org/x/sys/windows"
)

const (
	whCBT             = 5
	hcbtActivate      = 5
	wmNCDestroy       = 0x0082
	wmSysCommand      = 0x0112
	scKeyMenu         = 0xF100
	systemCommandMask = 0xFFF0
	altMenuSubclassID = 1
)

func configurePortableStorage(appOptions *options.App, app *App, executableDir string) error {
	markerPath := filepath.Join(executableDir, "portable.flag")
	marker, err := os.Stat(markerPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read portable mode marker: %w", err)
	}
	if !marker.Mode().IsRegular() {
		return fmt.Errorf("portable mode marker %q must be a file", markerPath)
	}

	webviewDir := filepath.Join(executableDir, "webview")
	for _, directory := range []string{
		filepath.Join(executableDir, "settings", "defaults"),
		filepath.Join(executableDir, "projects"),
		webviewDir,
	} {
		if err := os.MkdirAll(directory, 0o755); err != nil {
			return fmt.Errorf("create portable directory: %w", err)
		}
		probe, err := os.CreateTemp(directory, ".write-check-*")
		if err != nil {
			return fmt.Errorf("check portable directory is writable: %w", err)
		}
		if err := errors.Join(probe.Close(), os.Remove(probe.Name())); err != nil {
			return fmt.Errorf("clean up portable write check: %w", err)
		}
	}

	if appOptions.Windows == nil {
		appOptions.Windows = &wailswindows.Options{}
	}
	appOptions.Windows.WebviewUserDataPath = webviewDir
	app.portableRoot = executableDir
	return nil
}

func runDesktop(appOptions *options.App, app *App) error {
	executable, err := os.Executable()
	if err != nil {
		return fmt.Errorf("locate VibeComposer executable: %w", err)
	}
	if err := configurePortableStorage(appOptions, app, filepath.Dir(executable)); err != nil {
		message, _ := windows.UTF16PtrFromString(fmt.Sprintf(
			"Could not start portable mode. Extract VibeComposer to a writable folder and try again.\n\n%v", err))
		title, _ := windows.UTF16PtrFromString("VibeComposer")
		windows.MessageBox(0, message, title, windows.MB_OK|windows.MB_ICONERROR)
		return err
	}

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	windowClass := "wailsWindow"
	if appOptions.Windows != nil && appOptions.Windows.WindowClassName != "" {
		windowClass = appOptions.Windows.WindowClassName
	}

	user32 := windows.NewLazySystemDLL("user32.dll")
	setWindowsHook := user32.NewProc("SetWindowsHookExW")
	callNextHook := user32.NewProc("CallNextHookEx")
	unhookWindowsHook := user32.NewProc("UnhookWindowsHookEx")

	comctl32 := windows.NewLazySystemDLL("comctl32.dll")
	setWindowSubclass := comctl32.NewProc("SetWindowSubclass")
	if err := setWindowSubclass.Find(); err != nil {
		log.Printf("Could not load Windows Alt menu filter support: %v", err)
		return wails.Run(appOptions)
	}
	removeWindowSubclass := comctl32.NewProc("RemoveWindowSubclass")
	defSubclassProc := comctl32.NewProc("DefSubclassProc")
	var subclass uintptr
	subclass = windows.NewCallback(func(hwnd uintptr, message uint32, wParam, lParam, id, _ uintptr) uintptr {
		if message == wmMidiFileDrag && handleMidiFileDrag(windows.HWND(hwnd)) {
			return 0
		}
		// Bare Alt and F10 can ask Windows to focus the menu even in a
		// window with no menu bar. Leave character commands such as Alt+Space alone.
		if appOptions.Menu == nil && message == wmSysCommand && wParam&systemCommandMask == scKeyMenu && lParam == 0 {
			return 0
		}
		if message == wmNCDestroy {
			midiDragWindow.CompareAndSwap(hwnd, 0)
			removeWindowSubclass.Call(hwnd, subclass, id)
		}
		result, _, _ := defSubclassProc.Call(hwnd, uintptr(message), wParam, lParam)
		return result
	})

	// Wails exposes no HWND callback. Find its main window on first activation,
	// while running on the window's own thread as SetWindowSubclass requires.
	var hook uintptr
	stopWatching := func() {
		if hook != 0 {
			if removed, _, _ := unhookWindowsHook.Call(hook); removed != 0 {
				hook = 0
			}
		}
	}
	watchActivation := windows.NewCallback(func(code int32, wParam, lParam uintptr) uintptr {
		if code == hcbtActivate {
			var className [256]uint16
			count, _ := windows.GetClassName(windows.HWND(wParam), &className[0], int32(len(className)))
			if windows.UTF16ToString(className[:count]) == windowClass {
				if installed, _, _ := setWindowSubclass.Call(wParam, subclass, altMenuSubclassID, 0); installed == 0 {
					log.Print("Could not install Windows window subclass")
				} else {
					midiDragWindow.Store(wParam)
				}
				stopWatching()
			}
		}
		result, _, _ := callNextHook.Call(0, uintptr(code), wParam, lParam)
		return result
	})
	hookHandle, _, err := setWindowsHook.Call(whCBT, watchActivation, 0, uintptr(windows.GetCurrentThreadId()))
	hook = hookHandle
	if hook == 0 {
		log.Printf("Could not watch for the Wails window to install its Windows subclass: %v", err)
	}
	defer stopWatching()
	return wails.Run(appOptions)
}
