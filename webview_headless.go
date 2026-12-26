//go:build !cgo || nowebview

package main

import "errors"

func showWebView(*AVCInput, []byte) (string, error) {
	return "", errors.New("interactive review requires WebView support (rebuild with CGO_ENABLED=1 without the nowebview tag)")
}
