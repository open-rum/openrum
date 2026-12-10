package event

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestNormalizeURLRemovesSensitivePartsAndDynamicSegments(t *testing.T) {
	safe, normalized, ok := NormalizeURL("HTTPS://Shop.Example.com:443/orders/018f4d9c-83a1-76c9-81c2-3020ab667004?token=secret#card")
	if !ok {
		t.Fatal("URL rejected")
	}
	if safe != "https://shop.example.com/orders/018f4d9c-83a1-76c9-81c2-3020ab667004" {
		t.Fatalf("safe=%q", safe)
	}
	if normalized != "https://shop.example.com/orders/:id" {
		t.Fatalf("normalized=%q", normalized)
	}
}

func TestNormalizeRouteUsesStableIdentifierPlaceholders(t *testing.T) {
	if got := NormalizeRoute("/users/1042/orders/abcdef0123456789"); got != "/users/:id/orders/:id" {
		t.Fatalf("route=%q", got)
	}
	if got := NormalizeRoute("https://example.com/users/1"); got != "" {
		t.Fatalf("absolute route=%q", got)
	}
}

// Routers name pages with templates (`setRoute` in the Browser SDK). A template
// passes through unchanged, so an explicit template wins over the heuristics,
// which still replace any identifier a template happens to contain.
func TestNormalizeRouteKeepsRouterTemplates(t *testing.T) {
	for route, want := range map[string]string{
		"/orders/:orderId/items/:itemId": "/orders/:orderId/items/:itemId",
		"/docs/:slug(.*)":                "/docs/:slug(.*)",
		"/:pathMatch(.*)*":               "/:pathMatch(.*)*",
		"/teams/[team]/settings":         "/teams/[team]/settings",
		"/reports/:id/2026":              "/reports/:id/:id",
	} {
		if got := NormalizeRoute(route); got != want {
			t.Fatalf("NormalizeRoute(%q) = %q, want %q", route, got, want)
		}
	}
}

// The Browser SDK runs the same cases (packages/browser-sdk/test/resources.test.ts),
// so the two sides fold build hashes identically.
func TestFoldBuildHashMatchesSharedCases(t *testing.T) {
	data, err := os.ReadFile(filepath.Join(protocolFixturesDirectory(t), "build-hash-cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name   string `json:"name"`
		Folded string `json:"folded"`
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, current := range cases {
		if got := FoldBuildHash(current.Name); got != current.Folded {
			t.Errorf("FoldBuildHash(%q) = %q, want %q", current.Name, got, current.Folded)
		}
	}
}

func TestNormalizeResourceURLFoldsHashesAndReadsHost(t *testing.T) {
	normalized, host, ok := NormalizeResourceURL("https://user:pw@cdn.example.com/a.js")
	if ok {
		t.Fatalf("credentials accepted: %q", normalized)
	}
	normalized, host, ok = NormalizeResourceURL("HTTPS://CDN.Example.com:8443/static/1042/app.a1b2c3d4.js?v=3#x")
	if !ok || normalized != "https://cdn.example.com:8443/static/:id/app.:hash.js" || host != "cdn.example.com:8443" {
		t.Fatalf("normalized=%q host=%q ok=%v", normalized, host, ok)
	}
	if _, _, ok := NormalizeResourceURL("data:image/png;base64,AAAA"); ok {
		t.Fatal("data URL accepted")
	}
}
