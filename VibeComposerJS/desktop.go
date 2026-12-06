//go:build !windows || bindings

package main

import (
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
)

func runDesktop(appOptions *options.App, _ *App) error {
	return wails.Run(appOptions)
}

func (a *App) SavePortableProject(_, _, _ string) (bool, error) {
	return false, nil
}
