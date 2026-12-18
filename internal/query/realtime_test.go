package query

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeRealtimeFilters(t *testing.T) {
	projectID := uuid.New()
	got, err := NormalizeRealtimeFilters(RealtimeFilters{
		ProjectID:   projectID,
		Environment: " production ",
		Country:     " cn ",
		Referrer:    " Google.com ",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Environment != "production" || got.Country != "CN" || got.Referrer != "google.com" {
		t.Fatalf("unexpected normalized filters: %+v", got)
	}
	if got.Limit != RealtimeFeedDefaultLimit {
		t.Fatalf("expected default limit %d, got %d", RealtimeFeedDefaultLimit, got.Limit)
	}
	if len(got.EventTypes) != 3 {
		t.Fatalf("expected 3 default event types, got %v", got.EventTypes)
	}

	if _, err := NormalizeRealtimeFilters(RealtimeFilters{ProjectID: uuid.Nil}); err == nil {
		t.Fatal("expected error for nil project ID")
	}
	if _, err := NormalizeRealtimeFilters(RealtimeFilters{ProjectID: projectID, Country: "CHN"}); err == nil {
		t.Fatal("expected error for invalid country code")
	}
	if _, err := NormalizeRealtimeFilters(RealtimeFilters{ProjectID: projectID, EventTypes: []string{"resource"}}); err == nil {
		t.Fatal("expected resource event type to be rejected from realtime feed")
	}
}

func TestBuildRealtimeCommonClauseAlwaysIncludesSortKeyPrefix(t *testing.T) {
	projectID := uuid.New()
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	where, args := buildRealtimeCommonClause(RealtimeFilters{
		ProjectID:   projectID,
		Environment: "production",
		Country:     "US",
		Referrer:    "github.com",
	}, defaultRealtimeSummaryEventTypes, now.Add(-RealtimeWindow), now)

	if !strings.HasPrefix(where, "project_id = ? AND event_type IN (?, ?, ?) AND timestamp >= ? AND timestamp <= ?") {
		t.Fatalf("where clause missing sort-key prefix pruning: %s", where)
	}
	if len(args) != 9 {
		t.Fatalf("expected 9 args, got %d", len(args))
	}
}

func TestResolveCountryHotspotDeterministicAcrossSlots(t *testing.T) {
	lat1, lon1, ok := ResolveCountryHotspot("CN", 0)
	if !ok || lat1 == 0 || lon1 == 0 {
		t.Fatalf("expected valid CN hotspot, got (%v, %v, %v)", lat1, lon1, ok)
	}
	lat2, lon2, ok := ResolveCountryHotspot("CN", 1)
	if !ok || (lat1 == lat2 && lon1 == lon2) {
		t.Fatalf("expected distinct multi-city hotspots for CN across slots, got (%v,%v) and (%v,%v)", lat1, lon1, lat2, lon2)
	}
	if _, _, ok := ResolveCountryHotspot("ZZ", 0); ok {
		t.Fatal("expected ZZ unknown country to have no hotspot")
	}
}

func TestClusterRealtimePointsConsolidatesAndBoundsCount(t *testing.T) {
	// Identical coordinates should consolidate and sum sessions + errors.
	dup := ClusterRealtimePoints([]RealtimeGeoPoint{
		{Country: "CN", City: "Shanghai", Latitude: 31.23, Longitude: 121.47, Sessions: 10, RecentErrors: 1},
		{Country: "CN", City: "Shanghai", Latitude: 31.23, Longitude: 121.47, Sessions: 5, RecentErrors: 2},
	}, 10)
	if len(dup) != 1 || dup[0].Sessions != 15 || dup[0].RecentErrors != 3 {
		t.Fatalf("expected consolidated single point with 15 sessions and 3 errors, got %+v", dup)
	}

	// Many nearby points exceeding target should cluster progressively below target.
	many := make([]RealtimeGeoPoint, 0, 25)
	for i := 0; i < 25; i++ {
		many = append(many, RealtimeGeoPoint{
			Country:   "US",
			City:      fmt.Sprintf("City-%d", i),
			Latitude:  37.0 + float64(i)*0.08,
			Longitude: -122.0 + float64(i)*0.08,
			Sessions:  uint64(30 - i),
		})
	}
	clustered := ClusterRealtimePoints(many, 8)
	if len(clustered) > 8 || len(clustered) == 0 {
		t.Fatalf("expected <= 8 clusters, got %d", len(clustered))
	}
	var total uint64
	for _, c := range clustered {
		total += c.Sessions
	}
	var expected uint64
	for _, p := range many {
		expected += p.Sessions
	}
	if total != expected {
		t.Fatalf("expected preserved total sessions %d, got %d", expected, total)
	}
}
