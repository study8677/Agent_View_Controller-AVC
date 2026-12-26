package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestDemoReviewAndPrint(t *testing.T) {
	for _, tc := range []struct {
		args []string
		view string
	}{
		{nil, "plan"},
		{[]string{"plan"}, "plan"},
		{[]string{"graph"}, "graph"},
	} {
		t.Run(tc.view, func(t *testing.T) {
			var out, diagnostic bytes.Buffer
			var shown []byte
			show := func(in *AVCInput, raw []byte) int {
				if in.View != tc.view || !in.Editable || len(in.Data) == 0 {
					t.Fatalf("unexpected demo input: %+v", in)
				}
				shown = raw
				return 0
			}
			if code := runDemo(tc.args, &out, &diagnostic, show); code != 0 || len(shown) == 0 || out.Len() > 0 {
				t.Fatalf("expected an interactive review, got code %d, out %q, stderr %q", code, out.String(), diagnostic.String())
			}
			code := runDemo(append([]string{"--print"}, tc.args...), &out, &diagnostic, nil)
			if code != 0 || !json.Valid(out.Bytes()) || !bytes.Equal(shown, out.Bytes()) || diagnostic.Len() != 0 {
				t.Fatalf("printed demo differs from reviewed input, code %d, stderr %q", code, diagnostic.String())
			}
		})
	}
}

func TestDemoUsage(t *testing.T) {
	for _, tc := range []struct {
		args []string
		code int
	}{
		{[]string{"--help"}, 0},
		{[]string{"unknown"}, 2},
		{[]string{"plan", "graph"}, 2},
		{[]string{"--bad-flag"}, 2},
	} {
		var out, diagnostic bytes.Buffer
		code := runDemo(tc.args, &out, &diagnostic, nil)
		if code != tc.code || out.Len() != 0 || diagnostic.Len() == 0 {
			t.Fatalf("args %v: got code %d, stdout %q, stderr %q", tc.args, code, out.String(), diagnostic.String())
		}
	}
}

func TestDemoOutputFailure(t *testing.T) {
	var diagnostic bytes.Buffer
	if code := runDemo([]string{"--print"}, failedWriter{}, &diagnostic, nil); code != 1 || !strings.Contains(diagnostic.String(), "write error") {
		t.Fatalf("code %d, stderr %q", code, diagnostic.String())
	}
}

func TestDemoCancel(t *testing.T) {
	var out, diagnostic bytes.Buffer
	code := runCLI([]string{"demo", "graph"}, nil, &out, &diagnostic, func(input *AVCInput, raw []byte) (string, error) {
		if input.View != "graph" || !bytes.Equal(raw, demoGraph) {
			t.Fatal("wrong demo")
		}
		return "", errCancelled
	})
	if code != 130 || out.Len() != 0 || diagnostic.Len() != 0 {
		t.Fatalf("code %d, stdout %q, stderr %q", code, out.String(), diagnostic.String())
	}
}
