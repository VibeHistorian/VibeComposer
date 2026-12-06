//go:build !windows || bindings

package main

import "errors"

const midiFileDragSupported = false

func dragMidiFile(string, []byte) (bool, error) {
	return false, errors.New("native MIDI file drag is available on Windows")
}
