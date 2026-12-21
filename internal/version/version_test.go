package version

import "testing"

func TestCompareSemver(t *testing.T) {
	tests := []struct {
		a, b string
		want int
	}{
		{"v1.2.0", "1.2.0", 0},
		{"v1.1.1", "v1.2.0", -1},
		{"v1.2.0", "v1.1.9", 1},
		{"v1.2.0-beta.1", "v1.2.0", 0},
		{"v2.0", "v1.99.99", 1},
		{"v1.10.0", "v1.2.5", 1},
		{"invalid", "v0.0.0", 0},
		{"V1.2.3+build.9", "v1.2.4", -1},
	}
	for _, tc := range tests {
		got := CompareSemver(tc.a, tc.b)
		if got != tc.want {
			t.Errorf("CompareSemver(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}
