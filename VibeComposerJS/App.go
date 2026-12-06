package main

import "encoding/base64"

// App exposes the Go methods that the Angular frontend can call through Wails.
type App struct {
	portableRoot string
}

// AppInfo is the small handshake used by the starter UI to detect the desktop host.
type AppInfo struct {
	Name         string `json:"name"`
	Version      string `json:"version"`
	MidiFileDrag bool   `json:"midiFileDrag"`
}

func NewApp() *App {
	return &App{}
}

func (a *App) GetAppInfo() AppInfo {
	return AppInfo{
		Name:         "VibeComposer",
		Version:      "0.4.0",
		MidiFileDrag: midiFileDragSupported,
	}
}

// DragMidiFile gives the native drop target a temporary copy of an exported MIDI file.
func (a *App) DragMidiFile(name, midiBase64 string) (bool, error) {
	midi, err := base64.StdEncoding.DecodeString(midiBase64)
	if err != nil {
		return false, err
	}
	return dragMidiFile(name, midi)
}
