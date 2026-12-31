//go:build cgo && !nowebview

package main

/*
#cgo linux freebsd openbsd netbsd pkg-config: gtk+-3.0
#cgo linux freebsd openbsd netbsd CFLAGS: -DAVC_GTK

#ifdef AVC_GTK
#include <gtk/gtk.h>
static int avc_display_available(void) { return gtk_init_check(NULL, NULL); }
#else
static int avc_display_available(void) { return 1; }
#endif
*/
import "C"

import (
	"errors"
	"os"

	webview "github.com/webview/webview_go"
)

func showWebView(input *AVCInput, raw []byte) (string, error) {
	// With no usable display the GTK backend returns a null native handle
	// wrapped in a non-nil Go WebView. Even Window() dereferences that handle.
	if C.avc_display_available() == 0 {
		return "", errors.New("cannot open WebView: no graphical display available")
	}
	title := input.Title
	if title == "" {
		title = input.View
	}

	restore := muteStderr()
	defer restore()
	// GTK debug mode sends browser console messages to the JSON stdout pipe.
	w := webview.New(false)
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
