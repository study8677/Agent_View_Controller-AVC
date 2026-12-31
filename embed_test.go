package main

import (
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestEmbeddedDocument(t *testing.T) {
	for _, token := range []string{"/*__STYLES__*/", "/*__APP_JS__*/", "/*__VIEWS_JS__*/"} {
		if strings.Contains(htmlContent, token) {
			t.Errorf("unresolved %s", token)
		}
	}
	for tag, count := range map[string]int{"<script>": 3, "</script": 3, "<style>": 1, "</style": 1} {
		if got := strings.Count(strings.ToLower(htmlContent), tag); got != count {
			t.Errorf("%s: got %d, want %d", tag, got, count)
		}
	}
	rest := htmlContent
	for _, asset := range []string{stylesCSS, graphCSS, appJS, planJS, graphJS, "<script>init();</script>"} {
		var ok bool
		_, rest, ok = strings.Cut(rest, asset)
		if !ok || asset == "" {
			t.Fatal("missing, empty or out-of-order embedded asset")
		}
	}
}

type testWindow struct {
	bindings     map[string]any
	fail         string
	html         string
	run          func()
	terminations atomic.Int32
}

func (w *testWindow) Bind(name string, fn any) error {
	if name == w.fail {
		return errors.New("binding failed")
	}
	w.bindings[name] = fn
	return nil
}
func (w *testWindow) SetHtml(html string) { w.html = html }
func (w *testWindow) Run()                { w.run() }
func (w *testWindow) Terminate()          { w.terminations.Add(1) }

func TestReviewWindow(t *testing.T) {
	const raw = `{"view":"plan","title":"</script> & ' \" \\ 你好"}`
	for _, action := range []string{"confirm", "cancel", "close"} {
		t.Run(action, func(t *testing.T) {
			w := &testWindow{bindings: make(map[string]any)}
			w.run = func() {
				if w.html != htmlContent || strings.Contains(w.html, raw) || w.bindings["getInputData"].(func() string)() != raw {
					t.Fatal("input must arrive unchanged via the binding only")
				}
				confirm := w.bindings["confirmResult"].(func(string))
				cancel := w.bindings["cancelAction"].(func())
				switch action {
				case "confirm":
					confirm("first")
					confirm("second")
					cancel()
				case "cancel":
					cancel()
					confirm("late")
				}
			}
			result, err := runWindow(w, []byte(raw))
			w.bindings["cancelAction"].(func())()
			if action == "confirm" {
				if result != "first" || err != nil {
					t.Fatalf("got %q, %v", result, err)
				}
			} else if result != "" || !errors.Is(err, errCancelled) {
				t.Fatalf("got %q, %v", result, err)
			}
			want := int32(1)
			if action == "close" {
				want = 0
			}
			if got := w.terminations.Load(); got != want {
				t.Fatalf("Terminate called %d times", got)
			}
		})
	}
}

func TestReviewWindowConcurrentCallbacks(t *testing.T) {
	for _, competing := range []string{"cancel", "close"} {
		t.Run(competing, func(t *testing.T) {
			w := &testWindow{bindings: make(map[string]any)}
			var group sync.WaitGroup
			w.run = func() {
				group.Go(func() { w.bindings["confirmResult"].(func(string))("accepted") })
				if competing == "cancel" {
					group.Go(w.bindings["cancelAction"].(func()))
					group.Wait()
				}
				// For a title-bar close, let Run return while confirm is in flight.
			}
			result, err := runWindow(w, nil)
			group.Wait()
			want := int32(1)
			if competing == "close" && err == errCancelled {
				want = 0
			}
			if w.terminations.Load() != want || !(result == "accepted" && err == nil || result == "" && err == errCancelled) {
				t.Fatalf("got %q, %v, %d terminations", result, err, w.terminations.Load())
			}
		})
	}
}

func TestReviewWindowBindFailure(t *testing.T) {
	for _, name := range []string{"getInputData", "confirmResult", "cancelAction"} {
		w := &testWindow{bindings: make(map[string]any), fail: name}
		if result, err := runWindow(w, nil); result != "" || err == nil || !strings.Contains(err.Error(), name) || w.html != "" {
			t.Errorf("failed %s binding: got %q, %v", name, result, err)
		}
	}
}
