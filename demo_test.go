package main

import (
	"bytes"
	"encoding/json"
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
			show := func(in *AVCInput, raw []byte) {
				if in.View != tc.view || !in.Editable || len(in.Data) == 0 {
					t.Fatalf("unexpected demo input: %+v", in)
				}
				shown = raw
			}
			if code := runDemo(tc.args, &out, &diagnostic, show); code != 0 || len(shown) == 0 || out.Len() > 0 {
				t.Fatalf("expected an interactive review, got code %d, out %q, stderr %q", code, out.String(), diagnostic.String())
			}
			code := runDemo(append([]string{"--print"}, tc.args...), &out, &diagnostic, func(*AVCInput, []byte) { t.Fatal("print opened a window") })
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
		code := runDemo(tc.args, &out, &diagnostic, func(*AVCInput, []byte) { t.Fatal("usage opened a window") })
		if code != tc.code || out.Len() != 0 || diagnostic.Len() == 0 {
			t.Fatalf("args %v: got code %d, stdout %q, stderr %q", tc.args, code, out.String(), diagnostic.String())
		}
	}
}
