//go:build integration

package query

import (
	"database/sql"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func openEventTestDatabase(t *testing.T) *sql.DB {
	t.Helper()
	database := openClickHouseIntegrationDatabase(t)
	if err := migrate.ClickHouseUp(t.Context(), database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	return database
}

func TestSessionTimelineConnectsBehaviorAPIAndErrorEvidence(t *testing.T) {
	database := openEventTestDatabase(t)
	ctx := t.Context()
	projectID, sessionID := uuid.New(), uuid.New()
	// Raw events expire after 14 days, so the fixture is dated relative to now.
	from := time.Now().UTC().Truncate(time.Hour).Add(-48*time.Hour + 492*time.Millisecond)
	pageAt, clickAt := dateTime64Arg(from.Add(time.Minute)), dateTime64Arg(from.Add(2*time.Minute))
	apiAt, errorAt := dateTime64Arg(from.Add(3*time.Minute)), dateTime64Arg(from.Add(4*time.Minute))
	_, err := database.ExecContext(ctx, `INSERT INTO rum_events
		(project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,
		page_url_normalized,route,navigation_type,sample_rate,custom_name,attributes,api_method,api_url_normalized,
		api_status,error_type,error_message,fingerprint,fingerprint_version,ingest_flags)
		VALUES
		(?,?, 'page_view',?,?, 'production',?,?,?, '/checkout','/checkout','navigate',1,'',map(),'','',0,'','','',1,[]),
		(?,?, 'custom',?,?, 'production',?,?,?, '/checkout','/checkout','',1,'ui.click',map('role','button'),'','',0,'','','',1,[]),
		(?,?, 'api',?,?, 'production',?,?,?, '/checkout','/checkout','',1,'',map(),'POST','https://api.example/orders',500,'','','',1,[]),
		(?,?, 'error',?,?, 'production',?,?,?, '/checkout','/checkout','',1,'',map(),'','',0,'TypeError','amount is undefined','v1:checkout',1,[])`,
		projectID, uuid.New(), pageAt, pageAt, sessionID, "visitor-a", uuid.New(),
		projectID, uuid.New(), clickAt, clickAt, sessionID, "visitor-a", uuid.New(),
		projectID, uuid.New(), apiAt, apiAt, sessionID, "visitor-a", uuid.New(),
		projectID, uuid.New(), errorAt, errorAt, sessionID, "visitor-a", uuid.New(),
	)
	if err != nil {
		t.Fatal(err)
	}
	result, err := NewEventRepository(database).ListSession(ctx, SessionTimelineFilters{
		ProjectID: projectID, SessionID: sessionID, From: from, To: from.Add(time.Hour),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Events) != 4 || result.Events[1].Kind != "click" || result.Events[2].APIStatus != 500 || result.Events[3].Fingerprint != "v1:checkout" {
		t.Fatalf("timeline=%+v", result)
	}
	clicks, err := NewEventRepository(database).ListSession(ctx, SessionTimelineFilters{
		ProjectID: projectID, SessionID: sessionID, From: from, To: from.Add(time.Hour), Kinds: []string{"click"},
	})
	if err != nil || len(clicks.Events) != 1 || clicks.Events[0].Kind != "click" {
		t.Fatalf("click timeline=%+v error=%v", clicks, err)
	}
}

const pagingFingerprint = "v1:paging"

// Bind UTC strings directly to the DateTime64 columns so the fixture retains milliseconds.
func insertSessionErrors(t *testing.T, database *sql.DB, projectID, sessionID uuid.UUID, timestamps []time.Time) []uuid.UUID {
	t.Helper()
	values := make([]string, 0, len(timestamps))
	var args []any
	ids := make([]uuid.UUID, len(timestamps))
	for index, at := range timestamps {
		ids[index] = uuid.New()
		userID := ""
		if index == len(timestamps)-1 {
			userID = "customer-42"
		}
		values = append(values, "(?,?,'error',?,?,?,?,?)")
		args = append(args, projectID, ids[index], dateTime64Arg(at), dateTime64Arg(at), sessionID, userID, pagingFingerprint)
	}
	_, err := database.ExecContext(t.Context(), `INSERT INTO rum_events
		(project_id,event_id,event_type,timestamp,received_at,session_id,user_id,fingerprint)
		SETTINGS insert_distributed_sync=1 VALUES `+strings.Join(values, ","), args...)
	if err != nil {
		t.Fatal(err)
	}
	return ids
}

func TestSessionTimelineMillisecondWindows(t *testing.T) {
	database := openEventTestDatabase(t)
	repository := NewEventRepository(database)
	second := time.Now().UTC().Truncate(time.Hour).Add(-time.Hour + 13*time.Second)
	at := func(ms int) time.Time { return second.Add(time.Duration(ms) * time.Millisecond) }
	for _, tc := range []struct {
		name       string
		timestamps []time.Time
		from, to   time.Time
	}{
		{"same millisecond", []time.Time{at(492), at(492), at(492), at(492), at(492), at(492)}, at(492), at(493)},
		{"session tail", []time.Time{at(100), at(900)}, at(100), at(901)},
		{"tail after an earlier second", []time.Time{at(100).Add(-time.Second), at(900)}, at(100).Add(-time.Second), at(901)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			filters := SessionTimelineFilters{ProjectID: uuid.New(), SessionID: uuid.New(), From: tc.from, To: tc.to}
			insertSessionErrors(t, database, filters.ProjectID, filters.SessionID, tc.timestamps)
			page, err := repository.ListSession(t.Context(), filters)
			if err != nil {
				t.Fatal(err)
			}
			if len(page.Events) != len(tc.timestamps) || page.Session.Events != uint64(len(tc.timestamps)) ||
				!page.Session.StartedAt.Equal(tc.timestamps[0]) || !page.Session.EndedAt.Equal(tc.timestamps[len(tc.timestamps)-1]) {
				t.Fatalf("got %d events, summary %+v", len(page.Events), page.Session)
			}
			for i, event := range page.Events {
				if !event.Timestamp.Equal(tc.timestamps[i]) || !event.ReceivedAt.Equal(tc.timestamps[i]) {
					t.Fatalf("event %d: timestamp=%s receivedAt=%s want %s", i, event.Timestamp, event.ReceivedAt, tc.timestamps[i])
				}
			}
			// Continue inside a timestamp tie, as well as across different timestamps.
			first := page.Events[0]
			filters.Cursor = encodeEventCursor(first.Timestamp, first.EventID)
			rest, err := repository.ListSession(t.Context(), filters)
			if err != nil {
				t.Fatal(err)
			}
			if len(rest.Events) != len(page.Events)-1 {
				t.Fatalf("after first event: got %d events, want %d", len(rest.Events), len(page.Events)-1)
			}
			for i, event := range rest.Events {
				if event.EventID != page.Events[i+1].EventID {
					t.Fatalf("after first event: event %d = %s, want %s", i, event.EventID, page.Events[i+1].EventID)
				}
			}
		})
	}
}

func TestEventPaginationWithinSecond(t *testing.T) {
	database := openEventTestDatabase(t)
	repository := NewEventRepository(database)
	projectID, sessionID := uuid.New(), uuid.New()
	second := time.Now().UTC().Truncate(time.Hour).Add(-24 * time.Hour)
	timestamps := make([]time.Time, 205)
	for i := range timestamps {
		timestamps[i] = second.Add(time.Duration(100+i) * time.Millisecond)
	}
	ids := insertSessionErrors(t, database, projectID, sessionID, timestamps)
	t.Run("session timeline", func(t *testing.T) {
		filters := SessionTimelineFilters{ProjectID: projectID, SessionID: sessionID, From: timestamps[0], To: timestamps[len(ids)-1], Limit: 100}
		for start := 0; start < len(ids); start += filters.Limit {
			page, err := repository.ListSession(t.Context(), filters)
			if err != nil {
				t.Fatal(err)
			}
			if page.Session.UserID != "customer-42" {
				t.Fatalf("latest user id=%q", page.Session.UserID)
			}
			end := min(start+filters.Limit, len(ids))
			wantMore := end < len(ids)
			if len(page.Events) != end-start || (page.NextCursor != "") != wantMore {
				t.Fatalf("offset %d: %d events, cursor=%q", start, len(page.Events), page.NextCursor)
			}
			for i, event := range page.Events {
				if event.EventID != ids[start+i] || !event.Timestamp.Equal(timestamps[start+i]) {
					t.Fatalf("offset %d: got %s at %s, want %s at %s", start+i, event.EventID, event.Timestamp, ids[start+i], timestamps[start+i])
				}
			}
			filters.Cursor = page.NextCursor
		}
	})
	t.Run("issue events", func(t *testing.T) {
		filters := IssueFilters{ProjectID: projectID, From: timestamps[0], To: timestamps[len(ids)-1].Add(time.Millisecond), Limit: 100}
		// The Issue returns newest first on every page, including when paging back up.
		newestFirst := slices.Clone(ids)
		slices.Reverse(newestFirst)
		readPage := func(want []uuid.UUID) EventPage {
			t.Helper()
			page, err := repository.ListIssueEvents(t.Context(), filters, pagingFingerprint)
			if err != nil {
				t.Fatal(err)
			}
			if len(page.Events) != len(want) {
				t.Fatalf("toward %q: got %d events, want %d", filters.Toward, len(page.Events), len(want))
			}
			for i, event := range page.Events {
				if event.EventID != want[i] {
					t.Fatalf("toward %q index %d: got %s, want %s", filters.Toward, i, event.EventID, want[i])
				}
			}
			return page
		}
		first := readPage(newestFirst[:100])
		filters.Cursor = first.NextCursor
		middle := readPage(newestFirst[100:200])
		filters.Cursor = middle.NextCursor
		last := readPage(newestFirst[200:])
		if last.NextCursor != "" {
			t.Fatal("unexpected next cursor on the oldest page")
		}
		filters.Toward, filters.Cursor = "newer", last.NewerCursor
		middle = readPage(newestFirst[100:200])
		filters.Cursor = middle.NewerCursor
		if newest := readPage(newestFirst[:100]); newest.NewerCursor != "" {
			t.Fatal("unexpected newer cursor on the newest page")
		}
	})
}

func TestSessionTimelineListsResourceLoads(t *testing.T) {
	database := openEventTestDatabase(t)
	ctx := t.Context()
	projectID, sessionID := uuid.New(), uuid.New()
	from := time.Now().UTC().Truncate(time.Hour).Add(-24 * time.Hour)
	pageAt, okAt, failedAt := dateTime64Arg(from.Add(time.Minute)), dateTime64Arg(from.Add(time.Minute+300*time.Millisecond)), dateTime64Arg(from.Add(2*time.Minute))
	_, err := database.ExecContext(ctx, `INSERT INTO rum_events
		(project_id,event_id,event_type,timestamp,received_at,environment,session_id,page_id,navigation_type,
		resource_type,resource_url,resource_host,resource_status,resource_success,resource_cache_hit,duration_ms,transfer_size)
		VALUES
		(?,?,'page_view',?,?,'production',?,?,'navigate','','','',0,false,false,0,0),
		(?,?,'resource',?,?,'production',?,?,'','script','https://cdn.example/app.:hash.js','cdn.example',200,true,true,12.5,0),
		(?,?,'resource',?,?,'production',?,?,'','image','https://img.example/hero.png','img.example',404,false,false,0,0)`,
		projectID, uuid.New(), pageAt, pageAt, sessionID, uuid.New(),
		projectID, uuid.New(), okAt, okAt, sessionID, uuid.New(),
		projectID, uuid.New(), failedAt, failedAt, sessionID, uuid.New(),
	)
	if err != nil {
		t.Fatal(err)
	}
	repository := NewEventRepository(database)
	result, err := repository.ListSession(ctx, SessionTimelineFilters{ProjectID: projectID, SessionID: sessionID, From: from, To: from.Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Events) != 3 || result.Events[0].Kind != "page_view" || result.Events[0].ResourceSuccess != nil {
		t.Fatalf("timeline=%+v", result.Events)
	}
	script, image := result.Events[1], result.Events[2]
	if script.Kind != "resource" || script.ResourceType != "script" || script.Title != "https://cdn.example/app.:hash.js" ||
		script.ResourceSuccess == nil || !*script.ResourceSuccess || !script.ResourceCacheHit || script.DurationMS != 12.5 {
		t.Fatalf("script=%+v", script)
	}
	if image.ResourceStatus != 404 || image.ResourceSuccess == nil || *image.ResourceSuccess {
		t.Fatalf("image=%+v", image)
	}
	resources, err := repository.ListSession(ctx, SessionTimelineFilters{ProjectID: projectID, SessionID: sessionID, From: from, To: from.Add(time.Hour), Kinds: []string{"resource"}})
	if err != nil || len(resources.Events) != 2 {
		t.Fatalf("resource timeline=%+v err=%v", resources.Events, err)
	}
}
