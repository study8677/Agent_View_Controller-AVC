package main

import (
	"errors"
	"fmt"
	"sync"
)

var errCancelled = errors.New("review cancelled")

// Only the native launcher needs the platform-specific window API.
type reviewWindow interface {
	Bind(string, any) error
	SetHtml(string)
	Run()
	Terminate()
}

func runWindow(w reviewWindow, raw []byte) (string, error) {
	var once sync.Once
	var result string
	var err error
	finish := func(value string, outcome error) {
		once.Do(func() {
			result, err = value, outcome
			w.Terminate()
		})
	}

	// Keep user input out of the inlined document and JavaScript source.
	for _, binding := range []struct {
		name string
		fn   any
	}{
		{"getInputData", func() string { return string(raw) }},
		{"confirmResult", func(value string) { finish(value, nil) }},
		{"cancelAction", func() { finish("", errCancelled) }},
	} {
		if bindErr := w.Bind(binding.name, binding.fn); bindErr != nil {
			return "", fmt.Errorf("bind %s: %w", binding.name, bindErr)
		}
	}
	w.SetHtml(htmlContent)
	w.Run()
	// Wait for the winning callback, or record a title-bar close and ignore late callbacks.
	once.Do(func() { err = errCancelled })
	return result, err
}
