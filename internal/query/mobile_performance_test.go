package query

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeMobilePerformanceFilters(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	valid, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID:   uuid.New(),
		From:        now.Add(-time.Hour),
		To:          now,
		Environment: " production ",
		Release:     " 2.4.0 ",
		OSVersion:   " 18.2 ",
		DeviceType:  " MOBILE ",
		Country:     " cn ",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if valid.Environment != "production" || valid.Release != "2.4.0" || valid.OSVersion != "18.2" ||
		valid.DeviceType != "mobile" || valid.Country != "CN" {
		t.Fatalf("unexpected normalized filters: %+v", valid)
	}

	// Reject ranges > 30 days or invalid country
	if _, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID: uuid.New(),
		From:      now.Add(-31 * 24 * time.Hour),
		To:        now,
	}); err == nil {
		t.Fatal("expected error for >30d window")
	}
	if _, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID: uuid.New(),
		From:      now.Add(-time.Hour),
		To:        now,
		Country:   "CHN",
	}); err == nil {
		t.Fatal("expected error for 3-letter country code")
	}
}
