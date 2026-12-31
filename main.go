package main

import (
	"bytes"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// version is injected at build time via:
//
//	go build -ldflags "-X main.version=v0.2.0"
var version = "dev"

// skillMarkdown is the SKILL.md text bundled into the binary so that
// `avc install-skill` works without needing the source tree on disk.
//
//go:embed skills/avc/SKILL.md
var skillMarkdown string

// AVCInput is the top-level JSON schema for AVC
type AVCInput struct {
	View       string          `json:"view"`
	Title      string          `json:"title"`
	Lang       string          `json:"lang"` // optional: "en" (default) or "zh"
	Data       json.RawMessage `json:"data"`
	Editable   bool            `json:"editable"`
	Actions    []string        `json:"actions"`
	TokenCount int             `json:"token_count,omitempty"` // optional: LLM response token count
}

const (
	exampleHint  = "  See examples/execution-plan.json or run: avc --help"
	schemaHintEN = "AVC expects JSON like: {\"view\":\"plan\",\"title\":\"...\",\"data\":{...}}"
)

// Sentinel errors so callers (and tests) can distinguish failure modes
var (
	ErrEmptyInput  = errors.New("no input provided")
	ErrInvalidJSON = errors.New("invalid JSON input")
	ErrMissingView = errors.New("missing required field 'view'")
)

// Decision represents what to do after parsing input.
type Decision struct {
	PassThrough bool      // true → write Input back to stdout, exit 0
	Input       *AVCInput // parsed input (always set on success)
	TokenCount  int       // resolved token count (from field or estimate)
}

func parseInput(raw []byte) (*AVCInput, error) {
	// Treat whitespace-only stdin (e.g. `echo ''` gives "\n") as empty.
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, ErrEmptyInput
	}
	if !utf8.Valid(raw) {
		return nil, fmt.Errorf("%w: expected UTF-8", ErrInvalidJSON)
	}
	// Match JSON.parse in the WebView. Decoding straight into a Go struct
	// also matches keys case-insensitively and retains earlier scalar values
	// when a repeated key ends in null.
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidJSON, err)
	}
	in := AVCInput{Data: fields["data"]}
	for _, field := range []struct {
		key string
		dst any
	}{
		{"view", &in.View}, {"title", &in.Title}, {"lang", &in.Lang},
		{"editable", &in.Editable}, {"actions", &in.Actions}, {"token_count", &in.TokenCount},
	} {
		if value, ok := fields[field.key]; ok {
			if err := json.Unmarshal(value, field.dst); err != nil {
				return nil, fmt.Errorf("%w: %s: %v", ErrInvalidJSON, field.key, err)
			}
		}
	}
	if strings.TrimSpace(in.View) == "" {
		return nil, ErrMissingView
	}

	if in.TokenCount < 0 {
		return nil, fmt.Errorf("%w: token_count must be non-negative", ErrInvalidJSON)
	}
	return &in, nil
}

// decide validates the raw JSON and resolves the pass-through vs render decision.
func decide(raw []byte, thresholdN int, noThresh bool) (*Decision, error) {
	in, err := parseInput(raw)
	if err != nil {
		return nil, err
	}
	tc := in.TokenCount
	if tc == 0 {
		tc = estimateTokens(raw)
	}
	pass := false
	if !noThresh && thresholdN > 0 && tc <= thresholdN {
		pass = true
	}
	return &Decision{PassThrough: pass, Input: in, TokenCount: tc}, nil
}

// estimateTokens returns a rough token count for arbitrary bytes.
// ASCII bytes are ~4 bytes/token; multibyte (CJK) bytes are ~1.5 bytes/token.
// Counted separately and ceiling-divided so tiny inputs round up, not down.
func estimateTokens(b []byte) int {
	asciiBytes := 0
	multiByte := 0
	for _, c := range b {
		if c < 128 {
			asciiBytes++
		} else {
			multiByte++
		}
	}
	// Equivalent to ceil(asciiBytes/4) + ceil(2*multiByte/3), without
	// overflowing int for large buffers on 32-bit systems.
	return asciiBytes/4 + (asciiBytes%4+3)/4 + (multiByte - multiByte/3)
}

func main() {
	os.Exit(runCLI(os.Args[1:], os.Stdin, os.Stdout, os.Stderr, showWebView))
}

func runCLI(args []string, stdin io.Reader, out, diagnostic io.Writer, show func(*AVCInput, []byte) (string, error)) int {
	review := func(input *AVCInput, raw []byte) int {
		result, err := show(input, raw)
		if errors.Is(err, errCancelled) {
			return 130
		}
		if err != nil {
			fmt.Fprintf(diagnostic, "avc: %v\n", err)
			return 1
		}
		accepted, err := parseInput([]byte(result))
		if err != nil || accepted.View != input.View {
			fmt.Fprintln(diagnostic, "avc: invalid WebView result")
			return 1
		}
		return writeOutput(out, diagnostic, []byte(result+"\n"))
	}
	if len(args) > 0 {
		switch args[0] {
		case "demo":
			return runDemo(args[1:], out, diagnostic, review)
		case "install-skill":
			return runInstallSkill(args[1:], out, diagnostic)
		}
	}

	fs := flag.NewFlagSet("avc", flag.ContinueOnError)
	fs.SetOutput(diagnostic)
	threshold := fs.Int("threshold", 3000, "Token threshold to trigger WebView")
	noThreshold := fs.Bool("no-threshold", false, "Always show WebView regardless of token count")
	showVersion := fs.Bool("version", false, "Print version and exit")
	quiet := fs.Bool("quiet", false, "Suppress informational stderr messages (errors still go to stderr)")
	quietShort := fs.Bool("q", false, "Shorthand for --quiet")
	fs.Usage = func() {
		fmt.Fprintf(diagnostic, "avc %s — Agent View Controller\n", version)
		fmt.Fprintln(diagnostic, "Pipe JSON to avc to open an interactive WebView for human review.")
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Usage:  echo '<json>' | avc [flags]")
		fmt.Fprintln(diagnostic, "        avc demo [--print] [plan|graph]  # try a built-in example")
		fmt.Fprintln(diagnostic, "        avc install-skill [agent...]   # install SKILL.md for one or more agents")
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Flags:")
		fs.PrintDefaults()
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Use --no-threshold when every plan needs human confirmation.")
		fmt.Fprintln(diagnostic, "Exit codes:  0 = confirmed / pass-through, 130 = cancelled, 1 = input or runtime error, 2 = usage error")
	}
	if err := fs.Parse(args); err != nil {
		if err == flag.ErrHelp {
			return 0
		}
		return 2
	}
	if *threshold < 0 {
		fmt.Fprintln(diagnostic, "avc: --threshold must be non-negative")
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(diagnostic, "avc: unexpected argument %q. Try avc demo or avc --help.\n", fs.Arg(0))
		return 2
	}

	if *showVersion {
		return writeOutput(out, diagnostic, []byte(version+"\n"))
	}

	// Either form (--quiet / -q) flips the same effective bit.
	isQuiet := *quiet || *quietShort

	inputBytes, err := io.ReadAll(stdin)
	if err != nil {
		fmt.Fprintf(diagnostic, "avc: failed to read stdin: %v\n", err)
		return 1
	}

	dec, err := decide(inputBytes, *threshold, *noThreshold)
	if err != nil {
		switch {
		case errors.Is(err, ErrEmptyInput):
			fmt.Fprintln(diagnostic, "avc: no input provided.")
			fmt.Fprintln(diagnostic, "  Usage: echo '{\"view\":\"plan\",...}' | avc")
		case errors.Is(err, ErrInvalidJSON), errors.Is(err, ErrMissingView):
			fmt.Fprintf(diagnostic, "avc: %v\n", err)
			fmt.Fprintln(diagnostic, "  "+schemaHintEN)
		}
		fmt.Fprintln(diagnostic, exampleHint)
		return 1
	}

	if dec.PassThrough {
		if !isQuiet {
			fmt.Fprintf(diagnostic, "avc: token count (%d) ≤ threshold (%d), passing through\n", dec.TokenCount, *threshold)
		}
		return writeOutput(out, diagnostic, inputBytes)
	}

	return review(dec.Input, inputBytes)
}

func writeOutput(out, diagnostic io.Writer, data []byte) int {
	if _, err := out.Write(data); err != nil {
		fmt.Fprintf(diagnostic, "avc: failed to write stdout: %v\n", err)
		return 1
	}
	return 0
}

// ─── install-skill subcommand ───────────────────────────────────────────────

// skillTarget describes one place we can install SKILL.md to.
type skillTarget struct {
	Key   string // "claude", "codex", "gemini", "copilot" — what users type
	Label string // pretty label for stdout
	Dir   string // absolute install dir (~/.claude/skills/avc/, etc.)
}

// allSkillTargets enumerates every agent AVC knows about, in the order we'd
// auto-detect. Centralizing this here keeps install.sh and the Go installer
// in lockstep.
func allSkillTargets(home string) []skillTarget {
	return []skillTarget{
		{Key: "codex", Label: "Codex CLI", Dir: filepath.Join(home, ".codex", "skills", "avc")},
		{Key: "claude", Label: "Claude Code", Dir: filepath.Join(home, ".claude", "skills", "avc")},
		{Key: "gemini", Label: "Gemini CLI", Dir: filepath.Join(home, ".gemini", "skills", "avc")},
		{Key: "copilot", Label: "GitHub Copilot", Dir: filepath.Join(home, ".copilot", "skills", "avc")},
	}
}

// resolveSkillTargets is the pure planning step: given the user's args, the
// home dir, and a function that reports whether a given config dir exists,
// returns the list of targets we should install to.
//
// Rules:
//   - With explicit args, install to exactly those (unknown keys → error).
//   - Without args, install to every target whose ~/.<agent> directory exists.
//   - If no args AND no detection match → returns (nil, nil) so the caller
//     can decide what to do (we print a help message and exit 1).
func resolveSkillTargets(args []string, home string, exists func(string) bool) ([]skillTarget, error) {
	all := allSkillTargets(home)
	byKey := make(map[string]skillTarget, len(all))
	for _, t := range all {
		byKey[t.Key] = t
	}

	if len(args) > 0 {
		var picked []skillTarget
		var unknown []string
		for _, a := range args {
			a = strings.ToLower(strings.TrimSpace(a))
			if a == "" {
				continue
			}
			if t, ok := byKey[a]; ok {
				picked = append(picked, t)
			} else {
				unknown = append(unknown, a)
			}
		}
		if len(unknown) > 0 {
			known := make([]string, 0, len(all))
			for _, t := range all {
				known = append(known, t.Key)
			}
			return nil, fmt.Errorf("unknown agent(s): %s (known: %s)",
				strings.Join(unknown, ", "), strings.Join(known, ", "))
		}
		return picked, nil
	}

	// Auto-detect by config dir presence (parent of <key>/skills/avc).
	var picked []skillTarget
	for _, t := range all {
		// t.Dir is "<home>/.<key>/skills/avc"; the agent config dir is "<home>/.<key>".
		// Walk up two dirs.
		agentRoot := filepath.Dir(filepath.Dir(t.Dir))
		if exists(agentRoot) {
			picked = append(picked, t)
		}
	}
	return picked, nil
}

// runInstallSkill is the install-skill subcommand entrypoint. Returns the
// process exit code.
func runInstallSkill(args []string, out, diagnostic io.Writer) int {
	// Sub-flag set so `avc install-skill --help` is sensible. We also
	// honor --quiet/-q here so scripts can install silently.
	fs := flag.NewFlagSet("install-skill", flag.ContinueOnError)
	fs.SetOutput(diagnostic)
	quietSub := fs.Bool("quiet", false, "Suppress per-install stdout lines")
	quietSubShort := fs.Bool("q", false, "Shorthand for --quiet")
	fs.Usage = func() {
		fmt.Fprintln(diagnostic, "avc install-skill — copy SKILL.md to one or more agent skill dirs")
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Usage:")
		fmt.Fprintln(diagnostic, "  avc install-skill                # auto-detect (~/.codex, ~/.claude, ~/.gemini, ~/.copilot)")
		fmt.Fprintln(diagnostic, "  avc install-skill claude codex   # explicit list")
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Known agents: codex, claude, gemini, copilot")
		fmt.Fprintln(diagnostic, "")
		fmt.Fprintln(diagnostic, "Flags:")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		if err == flag.ErrHelp {
			return 0
		}
		return 2
	}

	home, err := os.UserHomeDir()
	if err != nil {
		fmt.Fprintf(diagnostic, "avc: cannot resolve home directory: %v\n", err)
		return 1
	}

	targets, err := resolveSkillTargets(fs.Args(), home, func(p string) bool {
		st, err := os.Stat(p)
		return err == nil && st.IsDir()
	})
	if err != nil {
		fmt.Fprintf(diagnostic, "avc: %v\n", err)
		return 1
	}

	if len(targets) == 0 {
		fmt.Fprintln(diagnostic, "avc: no agent config dir detected (~/.codex, ~/.claude, ~/.gemini, ~/.copilot)")
		fmt.Fprintln(diagnostic, "  Pass an explicit list, e.g.: avc install-skill claude codex")
		return 1
	}

	isQuiet := *quietSub || *quietSubShort
	failures := 0
	for _, t := range targets {
		if err := writeSkill(t.Dir, skillMarkdown); err != nil {
			fmt.Fprintf(diagnostic, "avc: failed to install %s → %s: %v\n", t.Label, t.Dir, err)
			failures++
			continue
		}
		if !isQuiet {
			if _, err := fmt.Fprintf(out, "✓ %s → %s\n", t.Label, prettyPath(t.Dir, home)); err != nil {
				fmt.Fprintf(diagnostic, "avc: failed to write stdout: %v\n", err)
				failures++
			}
		}
	}
	if failures > 0 {
		return 1
	}
	return 0
}

// Stage beside SKILL.md so a failed write never truncates an existing skill.
func writeSkill(dir, contents string) (err error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	dest := filepath.Join(dir, "SKILL.md")
	exists := false
	var mode os.FileMode
	createMode := os.FileMode(0o644) // New installations respect the umask.
	if info, err := os.Lstat(dest); err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a regular file", dest)
		}
		exists = true
		mode = info.Mode().Perm()
		createMode = 0o600
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	name := filepath.Join(dir, ".SKILL.md-"+rand.Text())
	tmp, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, createMode)
	if err != nil {
		return err
	}
	defer func() {
		if err == nil {
			return // The rename consumed the staging file.
		}
		if removeErr := os.Remove(name); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			// Windows cannot remove a read-only staging file.
			_ = os.Chmod(name, 0o600)
			_ = os.Remove(name)
		}
	}()
	_, err = tmp.WriteString(contents)
	if err == nil && exists {
		// Apply the original permissions after creation to bypass the umask.
		err = tmp.Chmod(mode)
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(name, dest)
}

// prettyPath swaps the user's home prefix for "~" so install lines look
// like "~/.claude/skills/avc/" instead of dumping the full absolute path.
func prettyPath(p, home string) string {
	if home == "" {
		return p
	}
	rel, err := filepath.Rel(filepath.Clean(home), p)
	if err != nil || !filepath.IsLocal(rel) {
		return p
	}
	return filepath.Join("~", rel)
}
