package privacy

import "testing"

func TestScrubStringRemovesCommonSensitiveValues(t *testing.T) {
	input := "user@example.com Bearer secret-token-123 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature 4242 4242 4242 4242"
	got, changed := ScrubString(input, 1024)
	if !changed || got == input || containsAny(got, "user@example.com", "secret-token-123", "eyJhbGci", "4242 4242") {
		t.Fatalf("scrubbed=%q changed=%v", got, changed)
	}
}

func TestScrubAttributesDropsSensitiveKeysAndBoundsValues(t *testing.T) {
	got, changed := ScrubAttributes(map[string]string{
		"authorization": "Bearer secret",
		"member_level":  "gold",
		"contact":       "user@example.com",
	}, 20)
	if !changed || got["authorization"] != "" || got["member_level"] != "gold" || got["contact"] == "user@example.com" {
		t.Fatalf("attributes=%v changed=%v", got, changed)
	}
}

func containsAny(value string, candidates ...string) bool {
	for _, candidate := range candidates {
		if candidate != "" && len(value) >= len(candidate) {
			for index := 0; index+len(candidate) <= len(value); index++ {
				if value[index:index+len(candidate)] == candidate {
					return true
				}
			}
		}
	}
	return false
}

func TestScrubStringKeepsPackageVersionsAndRedactsEmails(t *testing.T) {
	for _, kept := range []string{
		"https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js",
		"https://unpkg.com/react@18.3.1/umd/react.production.min.js",
		"https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js",
		"https://cdn.jsdelivr.net/npm/@scope/pkg@1.2.3/index.js",
		"https://esm.sh/vue@3.5.0-beta.1",
	} {
		if got, changed := ScrubString(kept, 2048); changed || got != kept {
			t.Errorf("ScrubString(%q) = %q, changed=%v", kept, got, changed)
		}
	}
	for input, want := range map[string]string{
		"contact user@example.com today": "contact [REDACTED_EMAIL] today",
		"bob@sub.domain.co":              "[REDACTED_EMAIL]",
		"jane.doe+rum@corp.example.io":   "[REDACTED_EMAIL]",
		"ops@1and1.com":                  "[REDACTED_EMAIL]",
	} {
		if got, changed := ScrubString(input, 2048); !changed || got != want {
			t.Errorf("ScrubString(%q) = %q, want %q", input, got, want)
		}
	}
}
