package query

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/search"
)

type stubEventScanner struct {
	values []any
}

func (s stubEventScanner) Scan(dest ...any) error {
	for i := range dest {
		switch d := dest[i].(type) {
		case *uuid.UUID:
			*d = s.values[i].(uuid.UUID)
		case *time.Time:
			*d = s.values[i].(time.Time)
		case *string:
			*d = s.values[i].(string)
		case *uint16:
			*d = s.values[i].(uint16)
		case *uint32:
			*d = s.values[i].(uint32)
		case *bool:
			*d = s.values[i].(bool)
		case *[]string:
			*d = s.values[i].([]string)
		case *map[string]string:
			*d = s.values[i].(map[string]string)
		}
	}
	return nil
}

func TestScanEventSplitsTagsDeviceAndAppContext(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Millisecond)
	scanner := stubEventScanner{
		values: []any{
			uuid.New(), uuid.New(), now, now, "production",
			"2.4.0", "android-240", uuid.New(), "visitor-1", uuid.New(),
			"app://com.acme.shop/Checkout", "/Checkout",
			"", "", "Android", "15", "mobile", "US",
			"TypeError", "boom", "at Checkout (index.android.bundle:1:42)", "react.error_boundary",
			"v1:fp", uint16(1), false, []string{}, []string{}, uint32(1),
			map[string]string{
				"tag.tier":            "pro",
				"device.model":        "Pixel 9 Pro",
				"device.manufacturer": "Google",
				"device.network_type": "5g",
				"app.package_name":    "com.acme.shop",
				"app.version_code":    "240",
				"app.in_foreground":   "true",
			},
		},
	}

	event, err := scanEvent(scanner, true)
	if err != nil {
		t.Fatalf("scanEvent failed: %v", err)
	}
	if len(event.Tags) != 1 || event.Tags["tag.tier"] != "pro" {
		t.Fatalf("expected only tag.* in Tags, got %#v", event.Tags)
	}
	if event.Device["model"] != "Pixel 9 Pro" || event.Device["network_type"] != "5g" {
		t.Fatalf("unexpected Device context: %#v", event.Device)
	}
	if event.App["package_name"] != "com.acme.shop" || event.App["version_code"] != "240" {
		t.Fatalf("unexpected App context: %#v", event.App)
	}
}

func TestIssueSchemaSupportsMobileFilters(t *testing.T) {
	compiled, _, err := issueSchema.ParseAndCompile(`os:Android dist:android-240 attributes.device.model:"Pixel 9 Pro"`, search.Raw)
	if err != nil {
		t.Fatalf("expected mobile issue query to compile, got %v", err)
	}
	where, args := compiled.WhereSQL()
	if where == "" || len(args) < 3 {
		t.Fatalf("expected WHERE clause and args, got %q %#v", where, args)
	}
}
