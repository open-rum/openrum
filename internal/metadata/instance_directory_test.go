package metadata

import "testing"

func TestDirectoryQueryNormalizesPaging(t *testing.T) {
	for _, test := range []struct {
		input DirectoryQuery
		want  DirectoryQuery
	}{
		{DirectoryQuery{}, DirectoryQuery{Limit: DirectoryDefaultLimit}},
		{DirectoryQuery{Search: "  ada ", Limit: 500, Offset: -3}, DirectoryQuery{Search: "ada", Limit: DirectoryMaxLimit}},
		{DirectoryQuery{Limit: 20, Offset: 40}, DirectoryQuery{Limit: 20, Offset: 40}},
	} {
		if got := test.input.normalized(); got != test.want {
			t.Fatalf("normalized(%+v)=%+v want %+v", test.input, got, test.want)
		}
	}
}
