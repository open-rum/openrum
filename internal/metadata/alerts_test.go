package metadata

import (
	"math"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func validRuleFixture() CreateAlertRuleInput {
	return CreateAlertRuleInput{
		Name: "Error rate spike", Metric: AlertErrorRate, Comparator: "gte", Threshold: 2,
		WindowMinutes: 5, CooldownMinutes: 30, Environment: "production", Enabled: true,
	}
}

func TestValidAlertRuleMirrorsTheDatabaseConstraints(t *testing.T) {
	if !validAlertRule(validRuleFixture()) {
		t.Fatal("the recommended rule shape was rejected")
	}
	// An empty environment means "all environments" and is allowed by the
	// alert_rules CHECK, so it must not be treated as a missing value.
	anyEnvironment := validRuleFixture()
	anyEnvironment.Environment = ""
	if !validAlertRule(anyEnvironment) {
		t.Fatal("an unscoped rule was rejected")
	}
	for _, metric := range []AlertMetric{AlertINPP75, AlertCLSP75, AlertTTFBP75, AlertFCPP75,
		AlertAPIDurationP95, AlertAPI4xxRate, AlertResourceCacheHitRate, AlertPageViewCount} {
		for _, comparator := range []string{"lt", "lte"} {
			input := validRuleFixture()
			input.Metric, input.Comparator = metric, comparator
			if metric == AlertResourceCacheHitRate {
				input.ResourceType, input.ResourceHost = "script", "cdn.example.com:8443"
			}
			if !validAlertRule(input) {
				t.Errorf("rejected %s %s: %+v", metric, comparator, input)
			}
		}
	}

	for name, mutate := range map[string]func(CreateAlertRuleInput) CreateAlertRuleInput{
		"unknown metric": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Metric = AlertMetric("p99_latency")
			return input
		},
		"unsupported window": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.WindowMinutes = 7
			return input
		},
		"unsupported comparator": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Comparator = "eq"
			return input
		},
		"empty name": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Name = ""
			return input
		},
		"overlong name": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Name = strings.Repeat("n", 121)
			return input
		},
		"negative threshold": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Threshold = -1
			return input
		},
		"non-finite threshold": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Threshold = math.NaN()
			return input
		},
		"cooldown below floor": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.CooldownMinutes = 1
			return input
		},
		"cooldown above ceiling": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.CooldownMinutes = 1441
			return input
		},
		"malformed environment": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Environment = "Production"
			return input
		},
	} {
		if validAlertRule(mutate(validRuleFixture())) {
			t.Fatalf("%s was accepted", name)
		}
	}
}

func TestAlertDeepLinkTargetsThePageThatExplainsTheMetric(t *testing.T) {
	projectID := uuid.New()
	from := time.Date(2026, 9, 6, 11, 55, 0, 0, time.UTC)
	to := time.Date(2026, 9, 6, 12, 0, 0, 0, time.UTC)
	for _, testCase := range []struct {
		metric AlertMetric
		page   string
	}{
		{AlertErrorCount, "issues"},
		{AlertErrorRate, "issues"},
		{AlertAPIFailureRate, "apis"},
		{AlertAPI4xxRate, "apis"},
		{AlertAPIDurationP95, "apis"},
		{AlertLCPP75, "performance"},
		{AlertINPP75, "performance"},
		{AlertCLSP75, "performance"},
		{AlertTTFBP75, "performance"},
		{AlertFCPP75, "performance"},
		{AlertPageViewCount, "overview"},
		{AlertResourceCacheHitRate, "resources"},
		{AlertMetric("unknown"), "overview"},
	} {
		link := AlertDeepLink(projectID, testCase.metric, from, to, AlertScope{Environment: "production"})
		want := "/projects/" + projectID.String() + "/" + testCase.page + "?"
		if !strings.HasPrefix(link, want) {
			t.Fatalf("metric %q produced %q, want prefix %q", testCase.metric, link, want)
		}
		for _, part := range []string{"to=2026-09-06T12%3A00%3A00Z", "from=2026-09-06T11%3A55%3A00Z", "environment=production"} {
			if !strings.Contains(link, part) {
				t.Fatalf("metric %q lost %s: %q", testCase.metric, part, link)
			}
		}
	}
	if strings.Contains(AlertDeepLink(projectID, AlertErrorRate, from, to, AlertScope{}), "environment=") {
		t.Fatal("a rule over every environment must not pin one")
	}
}

// A static resource breach opens the Resources page narrowed the way the rule is,
// ranked by what breached.
func TestAlertDeepLinkNarrowsResourcesToTheRuleFilters(t *testing.T) {
	projectID := uuid.New()
	from := time.Date(2026, 9, 6, 11, 55, 0, 0, time.UTC)
	to := time.Date(2026, 9, 6, 12, 0, 0, 0, time.UTC)
	scope := AlertScope{Environment: "production", ResourceType: "script", ResourceHost: "cdn.example.com:8443"}
	for metric, sort := range map[AlertMetric]string{AlertResourceFailureRate: "failures", AlertResourceP95: "p95Duration"} {
		link := AlertDeepLink(projectID, metric, from, to, scope)
		if !strings.HasPrefix(link, "/projects/"+projectID.String()+"/resources?") {
			t.Fatalf("metric %q produced %q", metric, link)
		}
		for _, part := range []string{"from=2026-09-06T11%3A55%3A00Z", "to=2026-09-06T12%3A00%3A00Z",
			"environment=production", "resourceType=script", "search=cdn.example.com%3A8443", "sort=" + sort} {
			if !strings.Contains(link, part) {
				t.Fatalf("metric %q lost %s: %q", metric, part, link)
			}
		}
	}
	unscoped := AlertDeepLink(projectID, AlertResourceP95, from, to, AlertScope{})
	if strings.Contains(unscoped, "resourceType=") || strings.Contains(unscoped, "search=") {
		t.Fatalf("a rule over every resource must not pin a type or host: %q", unscoped)
	}
}

func TestValidAlertRuleScopesResourceFiltersToResourceMetrics(t *testing.T) {
	resource := validRuleFixture()
	resource.Metric, resource.Threshold = AlertResourceFailureRate, 5
	resource.ResourceType, resource.ResourceHost = "script", "cdn.example.com"
	if !validAlertRule(resource) {
		t.Fatal("a resource rule narrowed to scripts on one host was rejected")
	}
	p95 := resource
	p95.Metric, p95.ResourceType, p95.ResourceHost = AlertResourceP95, "", "localhost:4173"
	if !validAlertRule(p95) {
		t.Fatal("a P95 rule on a host with a port was rejected")
	}
	for name, mutate := range map[string]func(CreateAlertRuleInput) CreateAlertRuleInput{
		"type on a non-resource metric": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Metric = AlertErrorRate
			input.ResourceHost = ""
			return input
		},
		"host on a non-resource metric": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.Metric = AlertAPIFailureRate
			input.ResourceType = ""
			return input
		},
		"unknown type": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.ResourceType = "img"
			return input
		},
		"host with a scheme": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.ResourceHost = "https://cdn.example.com"
			return input
		},
		"host with a path": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.ResourceHost = "cdn.example.com/assets"
			return input
		},
		"uppercase host": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.ResourceHost = "CDN.example.com"
			return input
		},
		"overlong host": func(input CreateAlertRuleInput) CreateAlertRuleInput {
			input.ResourceHost = strings.Repeat("a", 254)
			return input
		},
	} {
		if validAlertRule(mutate(resource)) {
			t.Fatalf("%s was accepted", name)
		}
	}
	if normalizeAlertHost("  CDN.Example.com ") != "cdn.example.com" {
		t.Fatal("a host filter is not trimmed and lowercased")
	}
}
