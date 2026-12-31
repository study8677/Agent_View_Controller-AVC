//go:build !cgo || nowebview

package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestHeadlessRequiresReview(t *testing.T) {
	for _, args := range [][]string{{"--no-threshold"}, {"--threshold=0"}, {"demo"}, {"demo", "graph"}} {
		var out, diagnostic bytes.Buffer
		code := runCLI(args, strings.NewReader(`{"view":"plan"}`), &out, &diagnostic, showWebView)
		if code != 1 || out.Len() != 0 || !strings.Contains(diagnostic.String(), "WebView") {
			t.Errorf("%v: code %d, stdout %q, stderr %q", args, code, out.String(), diagnostic.String())
		}
	}
}
