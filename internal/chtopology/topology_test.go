package chtopology

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"io"
	"strings"
	"testing"
)

func TestParseModeAndValidateCluster(t *testing.T) {
	modeTests := []struct {
		raw     string
		want    Mode
		wantErr bool
	}{
		{raw: "", want: ModeAuto},
		{raw: "  AUTO ", want: ModeAuto},
		{raw: "standalone", want: ModeStandalone},
		{raw: "Replicated", want: ModeReplicated},
		{raw: "shared", want: ModeShared},
		{raw: "clustered", wantErr: true},
	}
	for _, tc := range modeTests {
		got, err := ParseMode(tc.raw)
		if (err != nil) != tc.wantErr {
			t.Fatalf("ParseMode(%q) err=%v wantErr=%v", tc.raw, err, tc.wantErr)
		}
		if !tc.wantErr && got != tc.want {
			t.Fatalf("ParseMode(%q)=%q want=%q", tc.raw, got, tc.want)
		}
	}

	clusterTests := []struct {
		raw     string
		want    string
		wantErr bool
	}{
		{raw: "", want: DefaultCluster},
		{raw: "openrum_cluster", want: "openrum_cluster"},
		{raw: "analytics-prod_01", want: "analytics-prod_01"},
		{raw: "9cluster", wantErr: true},
		{raw: "bad;DROP TABLE", wantErr: true},
		{raw: "bad'cluster", wantErr: true},
		{raw: strings.Repeat("a", 65), wantErr: true},
	}
	for _, tc := range clusterTests {
		got, err := ValidateCluster(tc.raw)
		if (err != nil) != tc.wantErr {
			t.Fatalf("ValidateCluster(%q) err=%v wantErr=%v", tc.raw, err, tc.wantErr)
		}
		if !tc.wantErr && got != tc.want {
			t.Fatalf("ValidateCluster(%q)=%q want=%q", tc.raw, got, tc.want)
		}
	}
}

func TestTopologyHelpers(t *testing.T) {
	replicated, err := New(ModeReplicated, "analytics-01")
	if err != nil {
		t.Fatal(err)
	}
	if !replicated.IsReplicated() || replicated.LocalSuffix() != "_local" {
		t.Fatalf("unexpected replicated flags: %+v", replicated)
	}
	if got := replicated.OnClusterClause(); got != " ON CLUSTER `analytics-01`" {
		t.Fatalf("OnClusterClause=%q", got)
	}
	if got := DefaultReplicated().OnClusterClause(); got != " ON CLUSTER openrum_cluster" {
		t.Fatalf("default OnClusterClause=%q", got)
	}
	if got := replicated.StorageTable("rum_events"); got != "rum_events_local" {
		t.Fatalf("StorageTable=%q", got)
	}
	if !replicated.IsAllowedAnalyticsTable("rum_events_local") || replicated.IsAllowedAnalyticsTable("rum_events") {
		t.Fatalf("replicated allowlist mismatch")
	}

	standalone, err := New(ModeStandalone, "ignored_cluster")
	if err != nil {
		t.Fatal(err)
	}
	if standalone.IsReplicated() || standalone.Cluster != "" || standalone.OnClusterClause() != "" {
		t.Fatalf("unexpected standalone topology: %+v", standalone)
	}
	if got := standalone.StorageTable("rum_events"); got != "rum_events" {
		t.Fatalf("standalone StorageTable=%q", got)
	}
	if got := standalone.ReplacingEngine("received_at"); got != "ReplacingMergeTree(received_at)" {
		t.Fatalf("standalone ReplacingEngine=%q", got)
	}
	if got := standalone.AggregatingEngine(); got != "AggregatingMergeTree()" {
		t.Fatalf("standalone AggregatingEngine=%q", got)
	}
	if !standalone.IsAllowedAnalyticsTable("rum_events") || standalone.IsAllowedAnalyticsTable("rum_events_local") {
		t.Fatalf("standalone allowlist mismatch")
	}

	shared, err := New(ModeShared, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := shared.ReplacingEngine("received_at"); got != "SharedReplacingMergeTree(received_at)" {
		t.Fatalf("shared ReplacingEngine=%q", got)
	}
	if got := shared.AggregatingEngine(); got != "SharedAggregatingMergeTree()" {
		t.Fatalf("shared AggregatingEngine=%q", got)
	}
	if got := shared.MergeTreeEngine(); got != "SharedMergeTree()" {
		t.Fatalf("shared MergeTreeEngine=%q", got)
	}
	if !IsKnownAnalyticsStorageTable("rum_events") || !IsKnownAnalyticsStorageTable("rum_events_local") || IsKnownAnalyticsStorageTable("users") {
		t.Fatalf("IsKnownAnalyticsStorageTable mismatch")
	}
}

func TestResolveAutoDetectionOrder(t *testing.T) {
	tests := []struct {
		name        string
		mode        Mode
		cluster     string
		localCount  uint64
		rumEngine   string
		clusterCnt  uint64
		sharedCount uint64
		want        Topology
	}{
		{
			name:        "explicit standalone skips probing",
			mode:        ModeStandalone,
			cluster:     "openrum_cluster",
			localCount:  1,
			clusterCnt:  1,
			sharedCount: 1,
			want:        Topology{Mode: ModeStandalone},
		},
		{
			name:        "explicit shared skips probing",
			mode:        ModeShared,
			cluster:     "openrum_cluster",
			clusterCnt:  1,
			sharedCount: 0,
			want:        Topology{Mode: ModeShared},
		},
		{
			name:        "auto preserves existing replicated tables even without cluster",
			mode:        ModeAuto,
			cluster:     "custom_cluster",
			localCount:  1,
			clusterCnt:  0,
			sharedCount: 1,
			want:        Topology{Mode: ModeReplicated, Cluster: "custom_cluster"},
		},
		{
			name:        "auto preserves existing standalone table even when cluster exists",
			mode:        ModeAuto,
			cluster:     "openrum_cluster",
			localCount:  0,
			rumEngine:   "ReplacingMergeTree",
			clusterCnt:  1,
			sharedCount: 0,
			want:        Topology{Mode: ModeStandalone},
		},
		{
			name:        "auto preserves existing shared table",
			mode:        ModeAuto,
			cluster:     "openrum_cluster",
			localCount:  0,
			rumEngine:   "SharedReplacingMergeTree",
			clusterCnt:  0,
			sharedCount: 1,
			want:        Topology{Mode: ModeShared},
		},
		{
			name:        "auto selects replicated when cluster exists on empty db",
			mode:        ModeAuto,
			cluster:     "analytics",
			localCount:  0,
			clusterCnt:  1,
			sharedCount: 1,
			want:        Topology{Mode: ModeReplicated, Cluster: "analytics"},
		},
		{
			name:        "auto selects shared when SharedMergeTree supported and no cluster",
			mode:        ModeAuto,
			cluster:     "openrum_cluster",
			localCount:  0,
			clusterCnt:  0,
			sharedCount: 1,
			want:        Topology{Mode: ModeShared},
		},
		{
			name:        "auto falls back to standalone",
			mode:        ModeAuto,
			cluster:     "openrum_cluster",
			localCount:  0,
			clusterCnt:  0,
			sharedCount: 0,
			want:        Topology{Mode: ModeStandalone},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			db := openFakeProbeDB(t, fakeProbeState{
				localCount:  tc.localCount,
				rumEngine:   tc.rumEngine,
				clusterCnt:  tc.clusterCnt,
				sharedCount: tc.sharedCount,
			})
			got, err := Resolve(context.Background(), db, tc.mode, tc.cluster)
			if err != nil {
				t.Fatalf("Resolve error = %v", err)
			}
			if got != tc.want {
				t.Fatalf("Resolve = %+v, want %+v", got, tc.want)
			}
		})
	}
}

type fakeProbeState struct {
	localCount  uint64
	rumEngine   string
	clusterCnt  uint64
	sharedCount uint64
}

func openFakeProbeDB(t *testing.T, state fakeProbeState) *sql.DB {
	t.Helper()
	db := sql.OpenDB(fakeProbeConnector{state: state})
	t.Cleanup(func() { _ = db.Close() })
	return db
}

type fakeProbeConnector struct{ state fakeProbeState }

func (c fakeProbeConnector) Connect(context.Context) (driver.Conn, error) {
	return fakeProbeConn{state: c.state}, nil
}
func (c fakeProbeConnector) Driver() driver.Driver { return nil }

type fakeProbeConn struct{ state fakeProbeState }

func (fakeProbeConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (fakeProbeConn) Close() error                        { return nil }
func (fakeProbeConn) Begin() (driver.Tx, error)           { return nil, driver.ErrSkip }

func (c fakeProbeConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	switch {
	case strings.Contains(query, "rum_events_local"):
		return &singleValueRows{col: "count", value: c.state.localCount}, nil
	case strings.Contains(query, "name = 'rum_events'"):
		if c.state.rumEngine == "" {
			return &singleValueRows{col: "engine", empty: true}, nil
		}
		return &singleValueRows{col: "engine", value: c.state.rumEngine}, nil
	case strings.Contains(query, "system.clusters"):
		return &singleValueRows{col: "count", value: c.state.clusterCnt}, nil
	case strings.Contains(query, "system.table_engines"):
		return &singleValueRows{col: "count", value: c.state.sharedCount}, nil
	default:
		return nil, driver.ErrSkip
	}
}

type singleValueRows struct {
	col   string
	value any
	empty bool
	done  bool
}

func (r *singleValueRows) Columns() []string { return []string{r.col} }
func (r *singleValueRows) Close() error      { return nil }
func (r *singleValueRows) Next(dest []driver.Value) error {
	if r.empty || r.done {
		return io.EOF
	}
	r.done = true
	dest[0] = r.value
	return nil
}
