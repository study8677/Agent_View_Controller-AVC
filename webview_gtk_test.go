//go:build cgo && !nowebview && (linux || freebsd || openbsd || netbsd)

package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestGTKWithoutDisplay(t *testing.T) {
	t.Setenv("GDK_BACKEND", "x11")
	t.Setenv("DISPLAY", "")
	var out, diagnostic bytes.Buffer
	code := runCLI([]string{"--no-threshold"}, strings.NewReader(`{"view":"plan"}`), &out, &diagnostic, showWebView)
	if code != 1 || out.Len() != 0 || !strings.Contains(diagnostic.String(), "display") {
		t.Fatalf("code %d, stdout %q, stderr %q", code, out.String(), diagnostic.String())
	}
}
