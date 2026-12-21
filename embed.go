package main

import (
	"embed"
	"io/fs"
)

//go:embed all:web
var embeddedWeb embed.FS

// WebFS returns the embedded frontend filesystem rooted at web/.
func WebFS() (fs.FS, error) {
	return fs.Sub(embeddedWeb, "web")
}
