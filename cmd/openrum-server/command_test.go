package main

import (
	"slices"
	"testing"
)

func TestCommand(t *testing.T) {
	for _, tc := range []struct {
		path string
		args []string
		mode string
		rest []string
	}{
		{"/app/openrum", []string{"migrate", "up", "all"}, "migrate", []string{"up", "all"}},
		{"/app/migrate", []string{"status", "postgres"}, "migrate", []string{"status", "postgres"}},
		{"/app/openrum-server", []string{"reset-password", "--help"}, "server", []string{"reset-password", "--help"}},
		{"api", []string{"reset-password"}, "api", []string{"reset-password"}},
		{"openrum", []string{"api", "reset-password"}, "api", []string{"reset-password"}},
		{"openrum", nil, "", nil},
		{"openrum", []string{"bad-mode"}, "bad-mode", nil},
		{"custom-server", nil, "server", nil},
	} {
		mode, rest := command(tc.path, tc.args)
		if mode != tc.mode || !slices.Equal(rest, tc.rest) {
			t.Errorf("command(%q,%q) = (%q,%q), want (%q,%q)", tc.path, tc.args, mode, rest, tc.mode, tc.rest)
		}
	}
}
