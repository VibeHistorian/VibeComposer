//go:build !bindings

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/wailsapp/wails/v2/pkg/options"
)

func TestPortableProjectExport(t *testing.T) {
	dir := t.TempDir()
	app := NewApp()
	first := `{"name":"Song"}`
	if saved, err := app.SavePortableProject("Song", "07-05_142_Song", first); saved || err != nil {
		t.Fatalf("nonportable save = %t, %v", saved, err)
	}
	if err := os.WriteFile(filepath.Join(dir, "portable.flag"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := configurePortableStorage(&options.App{}, app, dir); err != nil {
		t.Fatal(err)
	}

	second := `{"name":"Song","tempoBpm":150}`
	for _, contents := range []string{first, second} {
		if saved, err := app.SavePortableProject("Song", "07-05_142_Song", contents); !saved || err != nil {
			t.Fatalf("portable save = %t, %v", saved, err)
		}
	}
	folder := filepath.Join(dir, "projects", "Song")
	for filename, want := range map[string]string{
		"07-05_142_Song.vibe.json": first, "07-05_142_Song (2).vibe.json": second,
	} {
		got, err := os.ReadFile(filepath.Join(folder, filename))
		if err != nil || string(got) != want {
			t.Fatalf("read %q = %q, %v", filename, got, err)
		}
	}
}
