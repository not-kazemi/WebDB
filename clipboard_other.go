//go:build !windows

package main

import "errors"

func copyToClipboard(text string) error {
	return errors.New("a vágólapra másolás parancssorból csak Windows rendszeren támogatott")
}
