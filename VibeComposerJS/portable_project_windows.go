//go:build !bindings

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

// SavePortableProject writes an initial project export when portable mode is active.
func (a *App) SavePortableProject(name, exportName, projectJSON string) (bool, error) {
	if a.portableRoot == "" {
		return false, nil
	}
	if !json.Valid([]byte(projectJSON)) {
		return false, errors.New("invalid project JSON")
	}
	root, err := os.OpenRoot(a.portableRoot)
	if err != nil {
		return false, fmt.Errorf("open portable directory: %w", err)
	}
	defer root.Close()

	projects, err := root.OpenRoot("projects")
	if err != nil {
		return false, fmt.Errorf("open projects directory: %w", err)
	}
	defer projects.Close()
	projectDir := portablePathName(name)
	if err := projects.MkdirAll(projectDir, 0o755); err != nil {
		return false, fmt.Errorf("create portable project directory: %w", err)
	}
	dir, err := projects.Open(projectDir)
	if err != nil {
		return false, fmt.Errorf("open portable project directory: %w", err)
	}
	defer dir.Close()
	directory, err := portableDirectoryPath(windows.Handle(dir.Fd()))
	if err != nil {
		return false, fmt.Errorf("resolve portable project directory: %w", err)
	}

	temp, err := os.CreateTemp(directory, ".project-*.tmp")
	if err != nil {
		return false, fmt.Errorf("create temporary project export: %w", err)
	}
	defer os.Remove(temp.Name())
	_, writeErr := temp.WriteString(projectJSON)
	if err := errors.Join(writeErr, temp.Close()); err != nil {
		return false, fmt.Errorf("write temporary project export: %w", err)
	}
	from, err := windows.UTF16PtrFromString(temp.Name())
	if err != nil {
		return false, err
	}
	stem := portablePathName(exportName)
	for index := 1; ; index++ {
		filename := stem + ".vibe.json"
		if index > 1 {
			filename = fmt.Sprintf("%s (%d).vibe.json", stem, index)
		}
		to, err := windows.UTF16PtrFromString(filepath.Join(directory, filename))
		if err != nil {
			return false, err
		}
		// MoveFile publishes the finished export without replacing an earlier one.
		err = windows.MoveFile(from, to)
		if err == nil {
			return true, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return false, fmt.Errorf("publish portable project export %q: %w", filename, err)
		}
	}
}

func portablePathName(name string) string {
	name = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '-'
		}
		return r
	}, name)
	// Leave room for the extension and a collision suffix within a Windows component.
	units := utf16.Encode([]rune(name))
	if len(units) > 200 {
		name = string(utf16.Decode(units[:200]))
	}
	name = strings.TrimRight(strings.TrimSpace(name), ". ")
	if name == "" {
		return "VibeComposer"
	}
	if !filepath.IsLocal(name) {
		return "_" + name
	}
	return name
}

func portableDirectoryPath(handle windows.Handle) (string, error) {
	buffer := make([]uint16, windows.MAX_PATH)
	for {
		length, err := windows.GetFinalPathNameByHandle(handle, &buffer[0], uint32(len(buffer)), 0)
		if err != nil {
			return "", err
		}
		if length < uint32(len(buffer)) {
			return windows.UTF16ToString(buffer[:length]), nil
		}
		buffer = make([]uint16, length+1)
	}
}
