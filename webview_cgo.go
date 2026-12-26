//go:build cgo && !nowebview

package main

import (
	"os"

	webview "github.com/webview/webview_go"
)

func showWebView(input *AVCInput, raw []byte) (string, error) {
	title := input.Title
	if title == "" {
		title = input.View
	}

	restore := muteStderr()
	defer restore()
	w := webview.New(true)
	defer w.Destroy()
	w.SetTitle("AVC · " + title)
	w.SetSize(1100, 750, webview.HintNone)
	return runWindow(w, raw)
}

// muteStderr redirects Go's os.Stderr to /dev/null and returns a restore
// function. This only suppresses Go-level writes, not native writes to fd 2.
func muteStderr() (restore func()) {
	devnull, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
	if err != nil {
		return func() {}
	}
	origStderr := os.Stderr
	os.Stderr = devnull
	return func() {
		os.Stderr = origStderr
		_ = devnull.Close()
	}
}
