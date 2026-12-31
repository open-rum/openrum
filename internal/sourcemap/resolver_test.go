package sourcemap

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveRegularAndIndexedMaps(t *testing.T) {
	regular := parseFixture(t, "regular.json")
	position, err := regular.Resolve(1, 0)
	if err != nil || position.Source != "src/checkout.ts" || position.Function != "checkout" || position.Line != 1 {
		t.Fatalf("position=%+v err=%v", position, err)
	}
	indexed := parseFixture(t, "indexed.json")
	position, err = indexed.Resolve(2, 0)
	if err != nil || position.Source != "src/second.ts" || position.Function != "second" {
		t.Fatalf("position=%+v err=%v", position, err)
	}
}

func TestParserReturnsFiniteFailures(t *testing.T) {
	tests := []struct {
		contents string
		failure  FailureCode
	}{
		{"not json", FailureInvalidMap},
		{`{"version":3,"sections":[{"offset":{"line":0,"column":0},"url":"external.map"}]}`, FailureUnsupportedIndex},
		{`{"version":3,"sections":[{"offset":{"line":1,"column":0},"map":{"version":3}},{"offset":{"line":0,"column":0},"map":{"version":3}}]}`, FailureInvalidMap},
	}
	for _, test := range tests {
		if _, err := Parse("https://cdn.example/app.js.map", []byte(test.contents)); FailureOf(err) != test.failure {
			t.Fatalf("contents=%s failure=%s err=%v", test.contents, FailureOf(err), err)
		}
	}
}

func TestMatchArtifactIsExactAndDetectsAmbiguity(t *testing.T) {
	candidate := ArtifactCandidate{ID: "one", Release: "web@1", Dist: "browser", ArtifactName: "~/assets/app.js.map"}
	matched, err := MatchArtifact([]ArtifactCandidate{candidate}, "web@1", "browser", "https://cdn.example/assets/app.js?v=1")
	if err != nil || matched.ID != "one" {
		t.Fatalf("matched=%+v err=%v", matched, err)
	}
	if _, err := MatchArtifact([]ArtifactCandidate{candidate}, "web@2", "browser", "https://cdn.example/assets/app.js"); FailureOf(err) != FailureMissingArtifact {
		t.Fatalf("failure=%s err=%v", FailureOf(err), err)
	}
	if _, err := MatchArtifact([]ArtifactCandidate{candidate, candidate}, "web@1", "browser", "https://cdn.example/assets/app.js"); FailureOf(err) != FailureAmbiguous {
		t.Fatalf("failure=%s err=%v", FailureOf(err), err)
	}
}

func TestMatchArtifactPreservesExactWebPathsWithWeChatPrefixes(t *testing.T) {
	rootMain := ArtifactCandidate{ID: "root-main", Release: "web@1", Dist: "", ArtifactName: "main.js.map"}
	appServiceMain := ArtifactCandidate{ID: "appservice-main", Release: "web@1", Dist: "", ArtifactName: "appservice/main.js.map"}
	appPrefixMain := ArtifactCandidate{ID: "app-prefix-main", Release: "web@1", Dist: "", ArtifactName: "__APP__/main.js.map"}

	// Exact Web path /appservice/main.js must match appservice/main.js.map, not main.js.map.
	matched, err := MatchArtifact([]ArtifactCandidate{rootMain, appServiceMain}, "web@1", "", "https://cdn.example/appservice/main.js")
	if err != nil || matched.ID != "appservice-main" {
		t.Fatalf("exact web /appservice/ match = %+v err=%v", matched, err)
	}

	// Without appservice/main.js.map, a Web frame under /appservice/ must not fall back to root main.js.map.
	if _, err := MatchArtifact([]ArtifactCandidate{rootMain}, "web@1", "", "https://cdn.example/appservice/main.js"); FailureOf(err) != FailureMissingArtifact {
		t.Fatalf("web /appservice/ unexpectedly matched root artifact: err=%v", err)
	}

	// Exact Web path /__APP__/main.js must match __APP__/main.js.map and not fall back to main.js.map.
	matched, err = MatchArtifact([]ArtifactCandidate{rootMain, appPrefixMain}, "web@1", "", "https://cdn.example/__APP__/main.js")
	if err != nil || matched.ID != "app-prefix-main" {
		t.Fatalf("exact web /__APP__/ match = %+v err=%v", matched, err)
	}
	if _, err := MatchArtifact([]ArtifactCandidate{rootMain}, "web@1", "", "https://cdn.example/__APP__/main.js"); FailureOf(err) != FailureMissingArtifact {
		t.Fatalf("web /__APP__/ unexpectedly matched root artifact: err=%v", err)
	}

	// WeChat DevTools local server and https://usr/ frames still resolve __APP__/app-service.js.map.
	wxMain := ArtifactCandidate{ID: "wx-main", Release: "1.0.0", Dist: "", ArtifactName: "__APP__/app-service.js.map"}
	for _, frameURL := range []string{
		"https://usr/app-service.js",
		"http://127.0.0.1:38219/appservice/app-service.js",
		"weapp:///app-service.js",
		"app-service.js",
	} {
		matched, err := MatchArtifact([]ArtifactCandidate{wxMain}, "1.0.0", "", frameURL)
		if err != nil || matched.ID != "wx-main" {
			t.Fatalf("wechat frame %q matched=%+v err=%v", frameURL, matched, err)
		}
	}
}

func parseFixture(t *testing.T, name string) *ParsedMap {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join("..", "..", "tests", "fixtures", "sourcemaps", name))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := Parse("https://cdn.example/assets/app.js.map", contents)
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}
