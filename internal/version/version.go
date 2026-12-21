package version

import (
	"strconv"
	"strings"
)

// Version is the current WebDB release version (overridable via -ldflags -X).
var Version = "v1.2.1"

const (
	// RepoOwner is the GitHub owner used for update checks.
	RepoOwner = "not-kazemi"
	// RepoName is the GitHub repository name used for update checks.
	RepoName = "WebDB"
)

func parseSemver(raw string) [3]int {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	var out [3]int
	parts := strings.Split(s, ".")
	for i := 0; i < len(parts) && i < 3; i++ {
		n, err := strconv.Atoi(strings.TrimSpace(parts[i]))
		if err == nil && n >= 0 {
			out[i] = n
		}
	}
	return out
}

// CompareSemver compares two semver strings (ignoring leading 'v' and pre-release/build suffixes).
// It returns -1 if a < b, 0 if a == b, and +1 if a > b.
func CompareSemver(a, b string) int {
	pa := parseSemver(a)
	pb := parseSemver(b)
	for i := 0; i < 3; i++ {
		if pa[i] < pb[i] {
			return -1
		}
		if pa[i] > pb[i] {
			return 1
		}
	}
	return 0
}
