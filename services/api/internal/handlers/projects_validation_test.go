package handlers

import (
	"math"
	"strings"
	"testing"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

func TestValidateCreateProjectNormalizesEnvironments(t *testing.T) {
	input, ok := validateCreateProject(createProjectRequest{
		Name:           "Storefront",
		Slug:           "storefront",
		SDKPlatform:    "react",
		AllowedOrigins: []string{"https://example.com"},
		Environment:    "production",
		Environments:   []string{"test", "production", "test"},
	}, uuid.New())
	if !ok {
		t.Fatal("expected project input to be valid")
	}
	if input.SDKPlatform != "react" {
		t.Fatalf("sdk platform = %q, want react", input.SDKPlatform)
	}
	want := []string{"production", "test"}
	if len(input.Environments) != len(want) {
		t.Fatalf("environments = %v, want %v", input.Environments, want)
	}
	for index := range want {
		if input.Environments[index] != want[index] {
			t.Fatalf("environments = %v, want %v", input.Environments, want)
		}
	}
}

func TestValidateProjectRejectsUnknownSDKPlatform(t *testing.T) {
	if _, ok := validateCreateProject(createProjectRequest{
		Name: "Storefront", Slug: "storefront", SDKPlatform: "rails",
		AllowedOrigins: []string{"https://example.com"},
	}, uuid.New()); ok {
		t.Fatal("expected unknown SDK platform to be rejected")
	}
	unknown := metadata.SDKPlatform("rails")
	if _, ok := validateUpdateProject(updateProjectRequest{SDKPlatform: &unknown}); ok {
		t.Fatal("expected unknown SDK platform update to be rejected")
	}
}

func TestValidateCreateProjectDefaultsSDKPlatform(t *testing.T) {
	input, ok := validateCreateProject(createProjectRequest{
		Name: "Storefront", Slug: "storefront",
		AllowedOrigins: []string{"https://example.com"},
	}, uuid.New())
	if !ok || input.SDKPlatform != metadata.SDKPlatformJavaScript {
		t.Fatalf("sdk platform = %q, valid = %v; want javascript", input.SDKPlatform, ok)
	}
}

func TestValidateCreateProjectAcceptsNativeMobileWithEmptyOrigins(t *testing.T) {
	for _, platform := range []metadata.SDKPlatform{metadata.SDKPlatformAndroid, metadata.SDKPlatformIOS, metadata.SDKPlatformReactNative, metadata.SDKPlatformHarmonyOS, metadata.SDKPlatformFlutter, metadata.SDKPlatformWeChatMiniProgram} {
		input, ok := validateCreateProject(createProjectRequest{
			Name:           "Shop " + string(platform),
			Slug:           "shop-" + string(platform),
			SDKPlatform:    platform,
			AllowedOrigins: []string{},
		}, uuid.New())
		if !ok || input.SDKPlatform != platform || len(input.AllowedOrigins) != 0 {
			t.Fatalf("%s project validation failed: valid=%v input=%+v", platform, ok, input)
		}
	}
}

func TestValidateUpdateProjectRejectsInvalidEnvironmentSets(t *testing.T) {
	empty := []string{}
	if _, ok := validateUpdateProject(updateProjectRequest{Environments: &empty}); ok {
		t.Fatal("expected an empty environment set to be rejected")
	}
	invalid := []string{"Production"}
	if _, ok := validateUpdateProject(updateProjectRequest{Environments: &invalid}); ok {
		t.Fatal("expected an invalid environment name to be rejected")
	}

	custom := []string{"production", "canary"}
	if _, ok := validateUpdateProject(updateProjectRequest{Environments: &custom}); ok {
		t.Fatal("expected an environment outside the fixed set to be rejected")
	}
	all := []string{"development", "test", "staging", "production"}
	if _, ok := validateUpdateProject(updateProjectRequest{Environments: &all}); !ok {
		t.Fatal("expected all four fixed environments to be accepted")
	}
	customDefault := "preview"
	if _, ok := validateUpdateProject(updateProjectRequest{Environment: &customDefault}); ok {
		t.Fatal("expected a default outside the fixed set to be rejected")
	}
}

func TestValidateCreateProjectGeneratesSlugWhenOmitted(t *testing.T) {
	for name, prefix := range map[string]string{
		"Shop H5 (Demo)": "shop-h5-demo-",
		"商城 H5":          "h5-",
		"商城":             "project-",
	} {
		input, ok := validateCreateProject(createProjectRequest{
			Name: name, AllowedOrigins: []string{"https://example.com"},
		}, uuid.New())
		if !ok {
			t.Fatalf("%q: expected project input to be valid", name)
		}
		if !strings.HasPrefix(input.Slug, prefix) || !validSlug(input.Slug) {
			t.Fatalf("%q: slug = %q, want valid slug with prefix %q", name, input.Slug, prefix)
		}
	}
	first := generatedProjectSlug("Storefront")
	if first == generatedProjectSlug("Storefront") {
		t.Fatalf("generated slugs repeat: %q", first)
	}
}

func TestValidateUpdateProjectRevenueCurrency(t *testing.T) {
	for _, value := range []string{"USD", "CNY", ""} {
		input, ok := validateUpdateProject(updateProjectRequest{RevenueCurrency: &value})
		if !ok || input.RevenueCurrency == nil || *input.RevenueCurrency != value {
			t.Fatalf("revenue currency %q was rejected or lost", value)
		}
	}
	for _, value := range []string{"usd", "XYZ", "US$", "dollar"} {
		if _, ok := validateUpdateProject(updateProjectRequest{RevenueCurrency: &value}); ok {
			t.Fatalf("revenue currency %q was accepted", value)
		}
	}
}

func TestValidateUpdateProjectErrorLimits(t *testing.T) {
	value := func(v int32) **int32 { pointer := &v; return &pointer }
	var none *int32
	for _, request := range []updateProjectRequest{
		{ErrorDedupeWindowMs: value(0)},
		{ErrorDedupeWindowMs: value(60_000)},
		{MaxErrorsPerMinute: value(1)},
		{MaxErrorsPerMinute: value(10_000)},
		{ErrorDedupeWindowMs: &none, MaxErrorsPerMinute: &none},
	} {
		if _, ok := validateUpdateProject(request); !ok {
			t.Fatalf("rejected %+v", request)
		}
	}
	for _, request := range []updateProjectRequest{
		{ErrorDedupeWindowMs: value(-1)},
		{ErrorDedupeWindowMs: value(60_001)},
		{MaxErrorsPerMinute: value(0)},
		{MaxErrorsPerMinute: value(10_001)},
	} {
		if _, ok := validateUpdateProject(request); ok {
			t.Fatalf("accepted %+v", request)
		}
	}
}

func TestCreateProjectSamplingAndRetention(t *testing.T) {
	request := createProjectRequest{Name: "Storefront", AllowedOrigins: []string{"https://example.com"}, RetentionDays: new(int16(60))}
	input, ok := validateCreateProject(request, uuid.New())
	if !ok || input.RetentionDays != 0 || input.ResourceSampleRate != nil {
		t.Fatal("creation must leave retention and omitted sampling to server defaults")
	}
	for _, rate := range []float64{0, 0.35, 1, -0.01, 1.01, math.NaN(), math.Inf(1)} {
		request.ResourceSampleRate = &rate
		input, ok = validateCreateProject(request, uuid.New())
		if ok != (rate >= 0 && rate <= 1) || (ok && (input.ResourceSampleRate == nil || *input.ResourceSampleRate != rate)) {
			t.Errorf("rate=%v, valid=%v, input=%+v", rate, ok, input)
		}
	}
}
