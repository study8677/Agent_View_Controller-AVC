package main

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"testing/iotest"
)

func TestEstimateTokens(t *testing.T) {
	cases := []struct {
		name  string
		input string
		low   int // expected count is in [low, high]
		high  int
	}{
		// 100 ASCII chars: ~25 tokens (100/4)
		{"pure ASCII 100 chars", strings.Repeat("a", 100), 24, 26},
		// 30 Chinese chars (3 bytes each, 90 bytes total): ~60 tokens (90*2/3)
		{"pure CJK 30 chars", strings.Repeat("中", 30), 55, 65},
		// Empty input → 0 tokens
		{"empty", "", 0, 0},
		// Mixed: 40 ASCII + 10 CJK (40 + 30 bytes) → 10 + 20 = ~30 tokens
		{"mixed", strings.Repeat("a", 40) + strings.Repeat("中", 10), 28, 32},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := estimateTokens([]byte(c.input))
			if got < c.low || got > c.high {
				t.Errorf("estimateTokens(%q): got %d, want in [%d, %d]",
					truncate(c.input, 20), got, c.low, c.high)
			}
		})
	}
}

func TestDecide_EmptyInput(t *testing.T) {
	cases := [][]byte{nil, {}, []byte("   "), []byte("\n"), []byte(" \t\n")}
	for _, raw := range cases {
		_, err := decide(raw, 3000, false)
		if !errors.Is(err, ErrEmptyInput) {
			t.Errorf("expected ErrEmptyInput for %q, got %v", raw, err)
		}
	}
}

func TestDecide_InvalidJSON(t *testing.T) {
	_, err := decide([]byte("not json"), 3000, false)
	if !errors.Is(err, ErrInvalidJSON) {
		t.Fatalf("expected ErrInvalidJSON, got %v", err)
	}
}

func TestDecide_MissingView(t *testing.T) {
	_, err := decide([]byte(`{"title":"hi"}`), 3000, false)
	if !errors.Is(err, ErrMissingView) {
		t.Fatalf("expected ErrMissingView, got %v", err)
	}
}

func TestDecide_PassThroughBelowThreshold(t *testing.T) {
	// Small JSON with explicit small token_count → should pass through
	raw := []byte(`{"view":"plan","title":"tiny","token_count":100,"data":{}}`)
	dec, err := decide(raw, 3000, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !dec.PassThrough {
		t.Errorf("expected pass-through for token_count=100 with threshold=3000")
	}
	if dec.Input.View != "plan" {
		t.Errorf("expected view='plan', got %q", dec.Input.View)
	}
	if dec.TokenCount != 100 {
		t.Errorf("expected TokenCount=100 (from JSON), got %d", dec.TokenCount)
	}
}

func TestDecide_RenderAboveThreshold(t *testing.T) {
	// Explicit large token_count → should render (no pass-through)
	raw := []byte(`{"view":"plan","title":"huge","token_count":5000,"data":{}}`)
	dec, err := decide(raw, 3000, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if dec.PassThrough {
		t.Errorf("expected render (not pass-through) for token_count=5000 with threshold=3000")
	}
}

func TestDecide_ExactTokenBoundary(t *testing.T) {
	cases := []struct {
		name            string
		raw             string
		noThreshold     bool
		wantPassThrough bool
	}{
		{
			name:            "below threshold (2999)",
			raw:             `{"view":"plan","title":"boundary","token_count":2999,"data":{}}`,
			noThreshold:     false,
			wantPassThrough: true,
		},
		{
			name:            "equal to threshold (3000)",
			raw:             `{"view":"plan","title":"boundary","token_count":3000,"data":{}}`,
			noThreshold:     false,
			wantPassThrough: true,
		},
		{
			name:            "above threshold (3001)",
			raw:             `{"view":"plan","title":"boundary","token_count":3001,"data":{}}`,
			noThreshold:     false,
			wantPassThrough: false,
		},
		{
			name:            "equal to threshold (3000) with no-threshold",
			raw:             `{"view":"plan","title":"boundary","token_count":3000,"data":{}}`,
			noThreshold:     true,
			wantPassThrough: false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dec, err := decide([]byte(tc.raw), 3000, tc.noThreshold)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if dec.PassThrough != tc.wantPassThrough {
				t.Errorf("decide(%s, noThreshold=%v): PassThrough=%v, want %v",
					tc.name, tc.noThreshold, dec.PassThrough, tc.wantPassThrough)
			}
		})
	}
}

func TestDecide_NoThresholdForcesRender(t *testing.T) {
	// Small JSON, but --no-threshold should force the render path
	raw := []byte(`{"view":"plan","token_count":50,"data":{}}`)
	dec, err := decide(raw, 3000, true) // noThresh=true
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if dec.PassThrough {
		t.Errorf("expected render when noThreshold=true, even with low token count")
	}
}

func TestDecide_FallbackToEstimate(t *testing.T) {
	// JSON without token_count → falls back to byte-based estimate.
	// Use small bytes to verify estimate triggers pass-through.
	raw := []byte(`{"view":"plan","data":{}}`)
	dec, err := decide(raw, 3000, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !dec.PassThrough {
		t.Errorf("small input without token_count should pass through under threshold")
	}
	if dec.TokenCount == 0 {
		t.Errorf("expected estimated token count > 0, got 0")
	}
}

func TestDecide_EstimateDrivesRenderForLargeInput(t *testing.T) {
	// Large input without token_count: the estimate alone must cross the
	// threshold and trigger the render path. Builds a JSON with a step label
	// large enough that the byte-based estimate exceeds 100.
	bigLabel := strings.Repeat("A", 2000) // ~500 ASCII tokens
	raw := []byte(`{"view":"plan","data":{"steps":[{"id":1,"label":"` + bigLabel + `"}]}}`)
	dec, err := decide(raw, 100, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if dec.PassThrough {
		t.Errorf("large input without token_count should render (not pass through) when estimate > threshold")
	}
	if dec.TokenCount <= 100 {
		t.Errorf("expected estimate > threshold (100), got %d", dec.TokenCount)
	}
}

func TestDecide_LangField(t *testing.T) {
	// Lang field should round-trip into the parsed input
	raw := []byte(`{"view":"plan","lang":"zh","token_count":50,"data":{}}`)
	dec, err := decide(raw, 3000, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if dec.Input.Lang != "zh" {
		t.Errorf("expected Lang='zh', got %q", dec.Input.Lang)
	}
}

func TestDecide_ThresholdZeroAlwaysRenders(t *testing.T) {
	// threshold=0 disables the check → always render
	raw := []byte(`{"view":"plan","token_count":10,"data":{}}`)
	dec, err := decide(raw, 0, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if dec.PassThrough {
		t.Errorf("threshold=0 should disable pass-through")
	}
}

// ───── install-skill subcommand ─────

func TestDispatchSubcommand(t *testing.T) {
	// Routing calls the real installer. Never write to a developer's home.
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	if err := os.Mkdir(filepath.Join(home, ".codex"), 0o755); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name     string
		args     []string
		wantCode int
	}{
		{"empty args → not handled (pipe mode)", []string{}, 1},
		{"unknown subcommand → not handled", []string{"frobnicate"}, 2},
		{"install-skill → handled", []string{"install-skill"}, 0},
		{"install-skill with extra args → handled", []string{"install-skill", "claude"}, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code := runCLI(c.args, strings.NewReader(""), io.Discard, io.Discard, nil)
			if code != c.wantCode {
				t.Errorf("runCLI(%v): code=%d, want %d", c.args, code, c.wantCode)
			}
		})
	}
	for _, agent := range []string{".claude", ".codex"} {
		content, err := os.ReadFile(filepath.Join(home, agent, "skills", "avc", "SKILL.md"))
		if err != nil || string(content) != skillMarkdown {
			t.Fatalf("%s installation in isolated home failed: %v", agent, err)
		}
	}
}

func TestResolveSkillTargets_ExplicitArgs(t *testing.T) {
	home := "/fake/home"
	exists := func(string) bool { return true } // not consulted on explicit-arg path

	targets, err := resolveSkillTargets([]string{"claude", "codex"}, home, exists)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(targets) != 2 {
		t.Fatalf("expected 2 targets, got %d", len(targets))
	}
	got := map[string]bool{}
	for _, tgt := range targets {
		got[tgt.Key] = true
	}
	if !got["claude"] || !got["codex"] {
		t.Errorf("missing expected target(s): %+v", targets)
	}
}

func TestResolveSkillTargets_UnknownAgent(t *testing.T) {
	_, err := resolveSkillTargets([]string{"emacs"}, "/fake/home", func(string) bool { return true })
	if err == nil {
		t.Fatal("expected error for unknown agent, got nil")
	}
	if !strings.Contains(err.Error(), "emacs") {
		t.Errorf("error should name the unknown agent, got: %v", err)
	}
}

func TestResolveSkillTargets_AutoDetect(t *testing.T) {
	// Only ~/.claude and ~/.gemini "exist" in this fake fs.
	exists := func(path string) bool {
		return filepath.Base(path) == ".claude" || filepath.Base(path) == ".gemini"
	}
	targets, err := resolveSkillTargets(nil, "/fake/home", exists)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(targets) != 2 {
		t.Fatalf("expected 2 auto-detected targets, got %d", len(targets))
	}
	keys := map[string]bool{}
	for _, tgt := range targets {
		keys[tgt.Key] = true
	}
	if !keys["claude"] || !keys["gemini"] {
		t.Errorf("expected claude+gemini auto-detected, got %+v", targets)
	}
}

func TestResolveSkillTargets_NoDetection(t *testing.T) {
	targets, err := resolveSkillTargets(nil, "/fake/home", func(string) bool { return false })
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(targets) != 0 {
		t.Errorf("expected 0 targets when nothing detected, got %d", len(targets))
	}
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

func TestTokenRounding(t *testing.T) {
	for text, want := range map[string]int{"a": 1, "abcd": 1, "abcde": 2, "é": 2, "中": 2, "🙂": 3, "a中": 3, "abcdé🙂": 5} {
		if got := estimateTokens([]byte(text)); got != want {
			t.Errorf("%q: got %d, want %d", text, got, want)
		}
	}
	raw := []byte(`{"view":"plan","token_count":0}`)
	n := estimateTokens(raw)
	for _, threshold := range []int{n - 1, n} {
		d, err := decide(raw, threshold, false)
		if err != nil || d.TokenCount != n || d.PassThrough != (threshold == n) {
			t.Errorf("threshold %d: %+v, %v", threshold, d, err)
		}
	}
}

func TestDecideMalformedInput(t *testing.T) {
	for _, raw := range []string{
		`{"view":"plan"} trailing`, `{"view":"plan"} {}`, `[]`, `{"view":false}`,
		`{"view":"plan","token_count":-1}`, `{"view":"graph","token_count":1.5}`,
		`{"view":"plan","editable":"yes"}`, `{"view":"plan","title":"` + "\xff" + `"}`,
	} {
		if d, err := decide([]byte(raw), 3000, false); d != nil || !errors.Is(err, ErrInvalidJSON) {
			t.Errorf("%q: got %+v, %v", raw, d, err)
		}
	}
	for _, raw := range []string{
		`null`, `{"view":null}`, `{"view":"  "}`, `{"View":"plan"}`, `{"view":"plan","view":null}`,
	} {
		if _, err := decide([]byte(raw), 3000, false); !errors.Is(err, ErrMissingView) {
			t.Errorf("%q: got %v", raw, err)
		}
	}
}

func TestDecideMatchesWebViewKeys(t *testing.T) {
	// JSON.parse distinguishes case and uses the final value of a repeated key,
	// including null. Metadata must not override the requested review.
	raw := []byte(`{"view":"plan","VIEW":"graph","editable":true,"Editable":false,"token_count":3001,"TOKEN_COUNT":1}`)
	d, err := decide(raw, 3000, false)
	if err != nil {
		t.Fatal(err)
	}
	if d.PassThrough || d.TokenCount != 3001 || d.Input.View != "plan" || !d.Input.Editable {
		t.Fatalf("unexpected decision: %+v, input: %+v", d, d.Input)
	}
	raw = []byte(`{"view":"plan","token_count":1,"token_count":null}`)
	d, err = decide(raw, 1, false)
	if err != nil || d.PassThrough || d.TokenCount != estimateTokens(raw) {
		t.Fatalf("expected estimate for final null count: %+v, %v", d, err)
	}
}

func TestCLI(t *testing.T) {
	const raw = "  " + `{"view":"plan", "extra":"你好", "token_count":3000}` + "\n\n"
	for _, tc := range []struct {
		args, input    string
		code           int
		stdout, stderr string
	}{
		{"", raw, 0, raw, "passing through"},
		{"-q", raw, 0, raw, ""},
		{"--quiet", raw, 0, raw, ""},
		{"--version", "", 0, version + "\n", ""},
		{"--help", "", 0, "", "Usage:"},
		{"--bogus", "", 2, "", "flag provided"},
		{"bogus", "", 2, "", "unexpected argument"},
		{"--threshold=-1", raw, 2, "", "non-negative"},
		{"", " \n", 1, "", "no input provided"},
		{"-q", "oops", 1, "", "invalid JSON"},
		{"", `{}`, 1, "", "missing required field"},
		{"", `{"view":"plan","token_count":-3}`, 1, "", "token_count"},
	} {
		var out, diagnostic bytes.Buffer
		code := runCLI(strings.Fields(tc.args), strings.NewReader(tc.input), &out, &diagnostic, nil)
		if code != tc.code || out.String() != tc.stdout || !strings.Contains(diagnostic.String(), tc.stderr) || (tc.stderr == "" && diagnostic.Len() != 0) {
			t.Errorf("%q %q: code %d, stdout %q, stderr %q", tc.args, tc.input, code, out.String(), diagnostic.String())
		}
	}
}

type failedWriter struct{}

func (failedWriter) Write([]byte) (int, error) { return 0, errors.New("write error") }

func TestCLIIOErrors(t *testing.T) {
	var diagnostic bytes.Buffer
	if code := runCLI(nil, iotest.ErrReader(errors.New("read error")), io.Discard, &diagnostic, nil); code != 1 || !strings.Contains(diagnostic.String(), "read error") {
		t.Errorf("code %d, stderr %q", code, diagnostic.String())
	}
	for _, args := range [][]string{nil, {"--version"}, {"--no-threshold"}} {
		diagnostic.Reset()
		show := func(_ *AVCInput, raw []byte) (string, error) { return string(raw), nil }
		if code := runCLI(args, strings.NewReader(`{"view":"plan"}`), failedWriter{}, &diagnostic, show); code != 1 || !strings.Contains(diagnostic.String(), "write error") {
			t.Errorf("args %v: code %d, stderr %q", args, code, diagnostic.String())
		}
	}
}

func TestCLIReview(t *testing.T) {
	const raw = `{"view":"plan","token_count":5}`
	const modified = `{"view":"plan","data":{"steps":[]},"extra":true}`
	for _, tc := range []struct {
		flag, result string
		err          error
		code         int
		stdout       string
	}{
		{"--no-threshold", modified, nil, 0, modified + "\n"},
		{"--threshold=0", "", errCancelled, 130, ""},
		{"--threshold=4", "", errors.New("unavailable"), 1, ""},
		{"--no-threshold", "broken", nil, 1, ""},
		{"--no-threshold", `{"view":"graph"}`, nil, 1, ""},
		{"--no-threshold", `{"view":"graph","View":"plan"}`, nil, 1, ""},
		{"--no-threshold", `{"view":"plan","view":null}`, nil, 1, ""},
	} {
		var out, diagnostic bytes.Buffer
		show := func(in *AVCInput, b []byte) (string, error) {
			if string(b) != raw || in.View != "plan" {
				t.Fatal("review input changed")
			}
			return tc.result, tc.err
		}
		code := runCLI([]string{tc.flag}, strings.NewReader(raw), &out, &diagnostic, show)
		if code != tc.code || out.String() != tc.stdout || (code == 1) != (diagnostic.Len() > 0) {
			t.Errorf("%+v: code %d, stdout %q, stderr %q", tc, code, out.String(), diagnostic.String())
		}
	}
}

func TestInstallSkill(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	if err := os.WriteFile(filepath.Join(home, ".gemini"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		args           string
		code           int
		stdout, stderr string
	}{
		{"--help", 0, "", "Usage:"},
		{"--bad", 2, "", "flag provided"},
		{"", 1, "", "no agent config dir"},
		{"codex unknown", 1, "", "unknown agent"},
		{"", 1, "", "no agent config dir"},
		{"-q CLAUDE", 0, "", ""},
		{"--quiet claude", 0, "", ""},
		{"gemini copilot", 1, "GitHub Copilot", "failed to install Gemini"},
	} {
		var out, diagnostic bytes.Buffer
		code := runInstallSkill(strings.Fields(tc.args), &out, &diagnostic)
		if code != tc.code || !strings.Contains(out.String(), tc.stdout) || !strings.Contains(diagnostic.String(), tc.stderr) || (tc.stdout == "") != (out.Len() == 0) || (tc.stderr == "") != (diagnostic.Len() == 0) {
			t.Errorf("args %q: code %d, stdout %q, stderr %q", tc.args, code, out.String(), diagnostic.String())
		}
	}
	if code := runInstallSkill([]string{"copilot"}, failedWriter{}, io.Discard); code != 1 {
		t.Errorf("failed output: code %d", code)
	}
	for _, name := range []string{".claude", ".copilot"} {
		b, err := os.ReadFile(filepath.Join(home, name, "skills", "avc", "SKILL.md"))
		if err != nil || string(b) != skillMarkdown {
			t.Errorf("install %s: %v", name, err)
		}
	}
}

func TestWriteSkillReplacement(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "nested", "avc")
	if err := writeSkill(dir, "old"); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "SKILL.md")
	// Set group write explicitly, even under the usual 0022 umask.
	if err := os.Chmod(file, 0o664); err != nil {
		t.Fatal(err)
	}
	// On Windows os.Stat may defer looking up the file ID until SameFile,
	// by which time the path names the replacement. Capture it by handle.
	original, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	before, err := original.Stat()
	closeErr := original.Close()
	if err != nil {
		t.Fatal(err)
	}
	if closeErr != nil {
		t.Fatal(closeErr)
	}
	if err := writeSkill(dir, "new"); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if os.SameFile(before, after) || before.Mode() != after.Mode() {
		t.Fatalf("expected replacement preserving permissions: before %v, after %v", before.Mode(), after.Mode())
	}
	if b, err := os.ReadFile(file); err != nil || string(b) != "new" {
		t.Fatalf("got %q, %v", b, err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
		t.Fatalf("unexpected files: %v, %v", files, err)
	}
}

func TestWriteSkillReadOnlyDestination(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "SKILL.md")
	if err := os.WriteFile(file, []byte("old"), 0o444); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(file, 0o600) })
	err := writeSkill(dir, "new")
	want := "new"
	if runtime.GOOS == "windows" {
		// Windows refuses to replace a read-only destination.
		if err == nil {
			t.Fatal("replaced a read-only destination")
		}
		want = "old"
	} else if err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(file); err != nil || string(b) != want {
		t.Fatalf("got %q, %v, want %q", b, err, want)
	}
	if info, err := os.Stat(file); err != nil || info.Mode().Perm()&0o200 != 0 {
		t.Fatalf("expected read-only file, got %v, %v", info, err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
		t.Fatalf("unexpected files: %v, %v", files, err)
	}
}

func TestWriteSkillRejectsNonRegularDestination(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "SKILL.md"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := writeSkill(dir, "new"); err == nil {
		t.Fatal("replaced directory")
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || !entries[0].IsDir() {
		t.Fatalf("entries %v, %v", entries, err)
	}
}

func TestPrettyPath(t *testing.T) {
	home := filepath.Join("people", "alice")
	sep := string(filepath.Separator)
	root := filepath.VolumeName(t.TempDir()) + sep
	for _, tc := range []struct{ path, home, want string }{
		{home, home, "~"},
		{home, home + sep, "~"},
		{filepath.Join(home, ".claude"), home, filepath.Join("~", ".claude")},
		{filepath.Join(home, ".claude"), home + sep, filepath.Join("~", ".claude")},
		{home + "2", home, home + "2"},
		{home, "", home},
		{root, root, "~"},
		{filepath.Join(root, ".codex"), root, filepath.Join("~", ".codex")},
	} {
		if got := prettyPath(tc.path, tc.home); got != tc.want {
			t.Errorf("prettyPath(%q, %q) = %q, want %q", tc.path, tc.home, got, tc.want)
		}
	}
}

func TestWriteSkillRejectsSymlink(t *testing.T) {
	dir := t.TempDir()
	original := filepath.Join(dir, "other.md")
	if err := os.WriteFile(original, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(original, filepath.Join(dir, "SKILL.md")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if err := writeSkill(dir, "new"); err == nil {
		t.Fatal("expected a non-regular destination error")
	}
	if b, err := os.ReadFile(original); err != nil || string(b) != "keep" {
		t.Fatalf("symlink target changed: %q, %v", b, err)
	}
}
