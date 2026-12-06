//go:build !bindings

package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	midiFileDragSupported = true
	wmMidiFileDrag        = 0x8000 + 1 // WM_APP + 1
	dragDropSuccess       = 0x00040100 // DRAGDROP_S_DROP
	dropEffectCopy        = 1
	midiDragDirPrefix     = "drag-"
)

var (
	midiDragWindow  atomic.Uintptr
	midiDragPending atomic.Pointer[midiDragRequest]
	midiDragActive  sync.Mutex
	midiDragCleanup sync.Once

	dragUser32      = windows.NewLazySystemDLL("user32.dll")
	postDragMessage = dragUser32.NewProc("PostMessageW")
	getDragKeyState = dragUser32.NewProc("GetAsyncKeyState")
	getDragMetric   = dragUser32.NewProc("GetSystemMetrics")
	releaseCapture  = dragUser32.NewProc("ReleaseCapture")
	dragOle32       = windows.NewLazySystemDLL("ole32.dll")
	oleInitialize   = dragOle32.NewProc("OleInitialize")
	oleUninitialize = dragOle32.NewProc("OleUninitialize")
	dragShell32     = windows.NewLazySystemDLL("shell32.dll")
	createShellItem = dragShell32.NewProc("SHCreateItemFromParsingName")
	shellDragDrop   = dragShell32.NewProc("SHDoDragDrop")

	iidShellItem   = windows.GUID{Data1: 0x43826d1e, Data2: 0xe718, Data3: 0x42ee, Data4: [8]byte{0xbc, 0x55, 0xa1, 0xe2, 0x61, 0xc3, 0x7b, 0xfe}}
	bhidDataObject = windows.GUID{Data1: 0xb8c0bd9f, Data2: 0xed24, Data3: 0x455c, Data4: [8]byte{0x83, 0xe6, 0xd5, 0x39, 0x0c, 0x4f, 0xe8, 0xc4}}
	iidDataObject  = windows.GUID{Data1: 0x0000010e, Data4: [8]byte{0xc0, 0, 0, 0, 0, 0, 0, 0x46}}
)

type midiDragRequest struct {
	path   string
	result chan midiDragResult
}

type midiDragResult struct {
	dropped bool
	err     error
}

func dragMidiFile(name string, midi []byte) (bool, error) {
	if !bytes.HasPrefix(midi, []byte("MThd")) || len(midi) < 14 {
		return false, errors.New("invalid exported MIDI file")
	}
	if !midiDragActive.TryLock() {
		return false, nil
	}
	defer midiDragActive.Unlock()
	hwnd := midiDragWindow.Load()
	if hwnd == 0 {
		return false, errors.New("the desktop window is not ready to drag files")
	}
	if !primaryMouseButtonDown() {
		return false, nil
	}

	root := filepath.Join(os.TempDir(), "VibeComposer-MIDI")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return false, fmt.Errorf("create MIDI drag storage: %w", err)
	}
	midiDragCleanup.Do(func() { go removeExpiredMidiDrags(root) })
	dir, err := os.MkdirTemp(root, midiDragDirPrefix)
	if err != nil {
		return false, fmt.Errorf("create temporary MIDI directory: %w", err)
	}
	path := filepath.Join(dir, midiDragFilename(name))
	dropped := false
	defer func() {
		if !dropped {
			os.Remove(path)
			os.Remove(dir)
		}
	}()
	if err := os.WriteFile(path, midi, 0o600); err != nil {
		return false, fmt.Errorf("write temporary MIDI: %w", err)
	}

	request := &midiDragRequest{path: path, result: make(chan midiDragResult, 1)}
	midiDragPending.Store(request)
	defer midiDragPending.CompareAndSwap(request, nil)
	// Post to the UI thread so OLE can call other apartments from its drag loop.
	if posted, _, err := postDragMessage.Call(hwnd, wmMidiFileDrag, 0, 0); posted == 0 {
		return false, fmt.Errorf("start MIDI drag: %w", err)
	}
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	var result midiDragResult
	select {
	case result = <-request.result:
	case <-timer.C:
		if midiDragPending.CompareAndSwap(request, nil) {
			return false, errors.New("the desktop window did not start the MIDI drag")
		}
		// Once the UI thread owns the request, wait for the user to drop or cancel.
		result = <-request.result
	}
	dropped = result.dropped
	return dropped, result.err
}

func midiDragFilename(name string) string {
	name = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		return r
	}, name)
	if runes := []rune(name); len(runes) > 100 {
		name = string(runes[:100])
	}
	name = strings.Trim(name, ". ")
	filename := name + ".mid"
	if name == "" || !filepath.IsLocal(filename) {
		return "VibeComposer.mid"
	}
	return filename
}

func removeExpiredMidiDrags(root string) {
	// A receiving application may open the path after its drop handler returns.
	cutoff := time.Now().Add(-24 * time.Hour)
	dirs, _ := os.ReadDir(root)
	for _, entry := range dirs {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), midiDragDirPrefix) {
			continue
		}
		info, err := entry.Info()
		if err != nil || info.ModTime().After(cutoff) || info.Mode()&os.ModeIrregular != 0 {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		files, _ := os.ReadDir(dir)
		for _, file := range files {
			if file.Type().IsRegular() && filepath.Ext(file.Name()) == ".mid" {
				os.Remove(filepath.Join(dir, file.Name()))
			}
		}
		os.Remove(dir)
	}
}

// The Wails window subclass receives the request on the UI thread, which owns
// the WebView's mouse capture and runs the OLE drag loop.
func handleMidiFileDrag(hwnd windows.HWND) bool {
	request := midiDragPending.Swap(nil)
	if request == nil {
		return false
	}
	dropped, err := shellDragMidiFile(hwnd, request.path)
	request.result <- midiDragResult{dropped, err}
	return true
}

func primaryMouseButtonDown() bool {
	const smSwapButton = 23
	key := uintptr(0x01) // VK_LBUTTON
	if swapped, _, _ := getDragMetric.Call(smSwapButton); swapped != 0 {
		key = 0x02 // VK_RBUTTON
	}
	state, _, _ := getDragKeyState.Call(key)
	return state&0x8000 != 0
}

type unknownVTable struct {
	queryInterface uintptr
	addRef         uintptr
	release        uintptr
}

type shellItem struct {
	vtable *struct {
		unknownVTable
		bindToHandler uintptr
	}
}

type shellDataObject struct {
	vtable *unknownVTable
}

func shellDragMidiFile(hwnd windows.HWND, path string) (bool, error) {
	if !primaryMouseButtonDown() {
		return false, nil
	}
	result, _, _ := oleInitialize.Call(0)
	if err := dragHRESULT("initialize OLE", result); err != nil {
		return false, err
	}
	defer oleUninitialize.Call()

	pathUTF16, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return false, err
	}
	var item *shellItem
	result, _, _ = createShellItem.Call(uintptr(unsafe.Pointer(pathUTF16)), 0,
		uintptr(unsafe.Pointer(&iidShellItem)), uintptr(unsafe.Pointer(&item)))
	if err := dragHRESULT("create MIDI shell item", result); err != nil {
		return false, err
	}
	defer syscall.SyscallN(item.vtable.release, uintptr(unsafe.Pointer(item)))

	var data *shellDataObject
	result, _, _ = syscall.SyscallN(item.vtable.bindToHandler, uintptr(unsafe.Pointer(item)), 0,
		uintptr(unsafe.Pointer(&bhidDataObject)), uintptr(unsafe.Pointer(&iidDataObject)), uintptr(unsafe.Pointer(&data)))
	if err := dragHRESULT("create file drop data", result); err != nil {
		return false, err
	}
	defer syscall.SyscallN(data.vtable.release, uintptr(unsafe.Pointer(data)))

	if !primaryMouseButtonDown() {
		return false, nil
	}
	releaseCapture.Call()
	var effect uint32
	result, _, _ = shellDragDrop.Call(uintptr(hwnd), uintptr(unsafe.Pointer(data)), 0, dropEffectCopy, uintptr(unsafe.Pointer(&effect)))
	return result == dragDropSuccess && effect == dropEffectCopy, dragHRESULT("drag MIDI file", result)
}

func dragHRESULT(operation string, result uintptr) error {
	if int32(result) < 0 {
		return fmt.Errorf("%s failed (HRESULT 0x%08X)", operation, uint32(result))
	}
	return nil
}
