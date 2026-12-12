package migrate

import (
	"reflect"
	"strings"
	"testing"

	"openrum/internal/chtopology"
	"openrum/migrations"
)

func TestSplitClickHouseStatements(t *testing.T) {
	source := `
-- a semicolon in a comment; is not a boundary
CREATE TABLE first (value String DEFAULT 'a;b') ENGINE = Memory;
/* nor is this one; */
CREATE TABLE second (` + "`quoted;name`" + ` UInt8) ENGINE = Memory;
`
	want := []string{
		"-- a semicolon in a comment; is not a boundary\nCREATE TABLE first (value String DEFAULT 'a;b') ENGINE = Memory",
		"/* nor is this one; */\nCREATE TABLE second (`quoted;name` UInt8) ENGINE = Memory",
	}
	if got := splitClickHouseStatements(source); !reflect.DeepEqual(got, want) {
		t.Fatalf("split statements = %#v, want %#v", got, want)
	}
}

func TestRenderAllClickHouseMigrationsAcrossTopologies(t *testing.T) {
	upMigrations, err := load(migrations.Files, "clickhouse")
	if err != nil {
		t.Fatal(err)
	}
	downMigrations, err := loadDown(migrations.Files, "clickhouse")
	if err != nil {
		t.Fatal(err)
	}
	if len(upMigrations) != 18 {
		t.Fatalf("expected 18 ClickHouse up migrations, got %d", len(upMigrations))
	}

	topologies := []struct {
		name              string
		topology          chtopology.Topology
		wantClusterClause string
		wantEngineHint    string
		forbidSubstrings  []string
	}{
		{
			name:              "replicated default cluster",
			topology:          chtopology.DefaultReplicated(),
			wantClusterClause: "ON CLUSTER openrum_cluster",
			wantEngineHint:    "ReplicatedReplacingMergeTree",
			forbidSubstrings:  []string{"{{", "}}", "SharedReplacingMergeTree"},
		},
		{
			name:              "replicated custom cluster",
			topology:          chtopology.Topology{Mode: chtopology.ModeReplicated, Cluster: "analytics_prod"},
			wantClusterClause: "ON CLUSTER analytics_prod",
			wantEngineHint:    "'analytics_prod'",
			forbidSubstrings:  []string{"{{", "}}", "openrum_cluster"},
		},
		{
			name:             "standalone",
			topology:         chtopology.Topology{Mode: chtopology.ModeStandalone},
			wantEngineHint:   "ReplacingMergeTree(received_at)",
			forbidSubstrings: []string{"{{", "}}", "ON CLUSTER", "_local", "Distributed(", "Replicated", "Shared"},
		},
		{
			name:             "shared",
			topology:         chtopology.Topology{Mode: chtopology.ModeShared},
			wantEngineHint:   "SharedReplacingMergeTree(received_at)",
			forbidSubstrings: []string{"{{", "}}", "ON CLUSTER", "_local", "Distributed(", "Replicated"},
		},
	}

	for _, tc := range topologies {
		t.Run(tc.name, func(t *testing.T) {
			var combinedUp strings.Builder
			for _, m := range upMigrations {
				rendered, err := RenderClickHouseSQL(m.Name, m.SQL, tc.topology)
				if err != nil {
					t.Fatalf("render up %s: %v", m.Name, err)
				}
				// A migration that only applies to one topology renders to nothing
				// elsewhere, which the runner records as applied without executing.
				if statements := splitClickHouseStatements(rendered); len(statements) == 0 && !strings.Contains(m.SQL, "{{- if .Standalone}}") {
					t.Fatalf("migration %s rendered zero statements", m.Name)
				}
				for _, forbidden := range tc.forbidSubstrings {
					if strings.Contains(rendered, forbidden) {
						t.Fatalf("up migration %s unexpectedly contains %q:\n%s", m.Name, forbidden, rendered)
					}
				}
				combinedUp.WriteString(rendered)
				combinedUp.WriteString("\n")
			}
			allUp := combinedUp.String()
			if tc.wantClusterClause != "" && !strings.Contains(allUp, tc.wantClusterClause) {
				t.Fatalf("rendered up migrations missing %q", tc.wantClusterClause)
			}
			if !strings.Contains(allUp, tc.wantEngineHint) {
				t.Fatalf("rendered up migrations missing %q", tc.wantEngineHint)
			}
			if tc.topology.Mode == chtopology.ModeStandalone && !strings.Contains(allUp, "AggregatingMergeTree()") {
				t.Fatalf("standalone migrations missing AggregatingMergeTree()")
			}
			if tc.topology.Mode == chtopology.ModeShared && !strings.Contains(allUp, "SharedAggregatingMergeTree()") {
				t.Fatalf("shared migrations missing SharedAggregatingMergeTree()")
			}

			for _, m := range downMigrations {
				rendered, err := RenderClickHouseSQL(m.Name, m.SQL, tc.topology)
				if err != nil {
					t.Fatalf("render down %s: %v", m.Name, err)
				}
				for _, forbidden := range tc.forbidSubstrings {
					if strings.Contains(rendered, forbidden) {
						t.Fatalf("down migration %s unexpectedly contains %q:\n%s", m.Name, forbidden, rendered)
					}
				}
			}
		})
	}
}

// Retried inserts and Kafka redeliveries reuse insert_deduplication_token; on a
// standalone server only an explicit window makes MergeTree honour it, and
// every rollup target needs one or aggregates double count.
func TestStandaloneDeduplicationCoversEveryConsumerWrittenTable(t *testing.T) {
	upMigrations, err := load(migrations.Files, "clickhouse")
	if err != nil {
		t.Fatal(err)
	}
	// 0014 covers the tables that existed then; a later rollup sets its own
	// window in the migration that creates it.
	var statements []string
	for _, m := range upMigrations {
		standalone, err := RenderClickHouseSQL(m.Name, m.SQL, chtopology.Topology{Mode: chtopology.ModeStandalone})
		if err != nil {
			t.Fatal(err)
		}
		statements = append(statements, splitClickHouseStatements(standalone)...)
		for _, topology := range []chtopology.Topology{chtopology.DefaultReplicated(), {Mode: chtopology.ModeShared}} {
			rendered, err := RenderClickHouseSQL(m.Name, m.SQL, topology)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(rendered, "non_replicated_deduplication_window") {
				t.Fatalf("%s topology rendered a deduplication window in %s; replicated engines deduplicate already", topology.Mode, m.Name)
			}
		}
	}
	for _, table := range chtopology.AnalyticsBaseTables() {
		if table == "event_stack_mappings" {
			continue // written by source map uploads, never through materialized views
		}
		want := "ALTER TABLE " + table + " MODIFY SETTING non_replicated_deduplication_window = 1000"
		found := false
		for _, statement := range statements {
			if strings.HasSuffix(statement, want) {
				found = true
			}
		}
		if !found {
			t.Errorf("standalone migrations do not set a deduplication window on %s", table)
		}
	}
}
