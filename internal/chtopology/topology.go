package chtopology

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// Mode selects how OpenRUM creates and manages ClickHouse tables.
type Mode string

const (
	ModeAuto       Mode = "auto"
	ModeStandalone Mode = "standalone"
	ModeReplicated Mode = "replicated"
	ModeShared     Mode = "shared"

	DefaultCluster = "openrum_cluster"
)

// analyticsBaseTables is the canonical list of ClickHouse analytics storage
// tables managed by retention, project deletion, and emergency partition
// cleanup. Keep this list in sync with ClickHouse migrations.
var analyticsBaseTables = []string{
	"event_stack_mappings",
	"behavior_metrics_1m",
	"measurement_metrics_1m",
	"performance_metrics_1m",
	"mobile_performance_metrics_1m",
	"wechat_experience_1m",
	"resource_metrics_1m",
	"resource_country_1m",
	"filter_metrics_1m",
	"session_metrics_1h",
	"usage_metrics_1h",
	"usage_records",
	"api_metrics_1m",
	"issue_metrics_5m",
	"project_metrics_1m",
	"rum_events",
}

// Topology represents a resolved concrete ClickHouse topology (never auto).
type Topology struct {
	Mode    Mode
	Cluster string
}

// ParseMode validates CLICKHOUSE_TOPOLOGY. Empty input defaults to auto.
func ParseMode(raw string) (Mode, error) {
	normalized := Mode(strings.ToLower(strings.TrimSpace(raw)))
	if normalized == "" {
		return ModeAuto, nil
	}
	switch normalized {
	case ModeAuto, ModeStandalone, ModeReplicated, ModeShared:
		return normalized, nil
	default:
		return "", fmt.Errorf("CLICKHOUSE_TOPOLOGY must be one of auto, standalone, replicated, or shared; got %q", raw)
	}
}

// ValidateCluster validates CLICKHOUSE_CLUSTER. Empty input defaults to
// DefaultCluster. Only safe ClickHouse cluster identifier characters are
// accepted because the name is interpolated into ON CLUSTER and Distributed DDL.
func ValidateCluster(raw string) (string, error) {
	cluster := strings.TrimSpace(raw)
	if cluster == "" {
		return DefaultCluster, nil
	}
	if len(cluster) > 64 {
		return "", fmt.Errorf("CLICKHOUSE_CLUSTER must not exceed 64 characters")
	}
	for index := 0; index < len(cluster); index++ {
		ch := cluster[index]
		isLetter := (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
		isDigit := ch >= '0' && ch <= '9'
		if index == 0 {
			if !isLetter && ch != '_' {
				return "", fmt.Errorf("CLICKHOUSE_CLUSTER must start with a letter or underscore; got %q", raw)
			}
			continue
		}
		if !isLetter && !isDigit && ch != '_' && ch != '-' {
			return "", fmt.Errorf("CLICKHOUSE_CLUSTER may contain only letters, digits, underscores, and hyphens; got %q", raw)
		}
	}
	return cluster, nil
}

// DefaultReplicated returns the legacy replicated topology using DefaultCluster.
func DefaultReplicated() Topology {
	return Topology{Mode: ModeReplicated, Cluster: DefaultCluster}
}

// New constructs a validated concrete Topology. ModeAuto is rejected; use
// Resolve to detect the topology against a live ClickHouse connection.
func New(mode Mode, cluster string) (Topology, error) {
	parsedMode, err := ParseMode(string(mode))
	if err != nil {
		return Topology{}, err
	}
	if parsedMode == ModeAuto {
		return Topology{}, fmt.Errorf("concrete ClickHouse topology required; got %q", mode)
	}
	validatedCluster, err := ValidateCluster(cluster)
	if err != nil {
		return Topology{}, err
	}
	if parsedMode != ModeReplicated {
		return Topology{Mode: parsedMode}, nil
	}
	return Topology{Mode: ModeReplicated, Cluster: validatedCluster}, nil
}

type queryRower interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Resolve determines the concrete ClickHouse topology for a connection.
//
// In auto mode, existing tables take precedence over cluster metadata so
// upgrades never switch an existing database to an incompatible table layout:
//  1. Existing `rum_events_local` -> replicated.
//  2. Existing non-Distributed `rum_events` -> shared (Shared* engine) or standalone.
//  3. Empty database with `CLICKHOUSE_CLUSTER` in `system.clusters` -> replicated.
//  4. Empty database supporting `SharedMergeTree` (e.g. ClickHouse Cloud) -> shared.
//  5. Otherwise -> standalone.
func Resolve(ctx context.Context, database queryRower, configuredMode Mode, cluster string) (Topology, error) {
	parsedMode, err := ParseMode(string(configuredMode))
	if err != nil {
		return Topology{}, err
	}
	validatedCluster, err := ValidateCluster(cluster)
	if err != nil {
		return Topology{}, err
	}
	if parsedMode != ModeAuto {
		return New(parsedMode, validatedCluster)
	}
	if database == nil {
		return Topology{}, errors.New("ClickHouse database handle is required to resolve auto topology")
	}

	var localCount uint64
	if err := database.QueryRowContext(
		ctx,
		"SELECT count() FROM system.tables WHERE database = currentDatabase() AND name = 'rum_events_local'",
	).Scan(&localCount); err != nil {
		return Topology{}, fmt.Errorf("detect existing replicated ClickHouse tables: %w", err)
	}
	if localCount > 0 {
		return Topology{Mode: ModeReplicated, Cluster: validatedCluster}, nil
	}

	var existingEngine string
	err = database.QueryRowContext(
		ctx,
		"SELECT engine FROM system.tables WHERE database = currentDatabase() AND name = 'rum_events' LIMIT 1",
	).Scan(&existingEngine)
	if err == nil && existingEngine != "" && existingEngine != "Distributed" {
		if strings.HasPrefix(existingEngine, "Shared") {
			return Topology{Mode: ModeShared}, nil
		}
		return Topology{Mode: ModeStandalone}, nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Topology{}, fmt.Errorf("detect existing ClickHouse rum_events engine: %w", err)
	}

	var clusterCount uint64
	if err := database.QueryRowContext(
		ctx,
		"SELECT count() FROM system.clusters WHERE cluster = ?",
		validatedCluster,
	).Scan(&clusterCount); err != nil {
		return Topology{}, fmt.Errorf("detect ClickHouse cluster %q: %w", validatedCluster, err)
	}
	if clusterCount > 0 {
		return Topology{Mode: ModeReplicated, Cluster: validatedCluster}, nil
	}

	var sharedCount uint64
	if err := database.QueryRowContext(
		ctx,
		"SELECT count() FROM system.table_engines WHERE name = 'SharedMergeTree'",
	).Scan(&sharedCount); err != nil {
		return Topology{}, fmt.Errorf("detect ClickHouse SharedMergeTree engine support: %w", err)
	}
	if sharedCount > 0 {
		return Topology{Mode: ModeShared}, nil
	}

	return Topology{Mode: ModeStandalone}, nil
}

// IsReplicated reports whether tables use the local + Distributed + ON CLUSTER layout.
func (topology Topology) IsReplicated() bool {
	return topology.Mode == ModeReplicated
}

// LocalSuffix returns "_local" for replicated topologies and "" for single-layer
// standalone/shared topologies.
func (topology Topology) LocalSuffix() string {
	if topology.IsReplicated() {
		return "_local"
	}
	return ""
}

// StorageTable resolves the physical MergeTree table name for a logical base table.
func (topology Topology) StorageTable(base string) string {
	return base + topology.LocalSuffix()
}

// OnClusterClause returns " ON CLUSTER <cluster>" for replicated topologies and
// "" for standalone/shared topologies.
func (topology Topology) OnClusterClause() string {
	if !topology.IsReplicated() {
		return ""
	}
	cluster := topology.Cluster
	if cluster == "" {
		cluster = DefaultCluster
	}
	if strings.ContainsRune(cluster, '-') {
		return " ON CLUSTER `" + cluster + "`"
	}
	return " ON CLUSTER " + cluster
}

// ReplacingEngine returns the ReplacingMergeTree engine expression for the topology.
func (topology Topology) ReplacingEngine(versionColumn string) string {
	switch topology.Mode {
	case ModeReplicated:
		return fmt.Sprintf("ReplicatedReplacingMergeTree('/clickhouse/tables/{uuid}/{shard}', '{replica}', %s)", versionColumn)
	case ModeShared:
		return fmt.Sprintf("SharedReplacingMergeTree(%s)", versionColumn)
	default:
		return fmt.Sprintf("ReplacingMergeTree(%s)", versionColumn)
	}
}

// AggregatingEngine returns the AggregatingMergeTree engine expression for the topology.
func (topology Topology) AggregatingEngine() string {
	switch topology.Mode {
	case ModeReplicated:
		return "ReplicatedAggregatingMergeTree('/clickhouse/tables/{uuid}/{shard}', '{replica}')"
	case ModeShared:
		return "SharedAggregatingMergeTree()"
	default:
		return "AggregatingMergeTree()"
	}
}

// MergeTreeEngine returns the MergeTree engine expression for foundation tables.
func (topology Topology) MergeTreeEngine() string {
	if topology.Mode == ModeShared {
		return "SharedMergeTree()"
	}
	return "MergeTree"
}

// MigrationTableEngine returns the engine expression for openrum_schema_migrations.
func (topology Topology) MigrationTableEngine() string {
	if topology.Mode == ModeShared {
		return "SharedReplacingMergeTree(applied_at)"
	}
	return "ReplacingMergeTree(applied_at)"
}

// AnalyticsBaseTables returns a copy of the canonical logical analytics table names.
func AnalyticsBaseTables() []string {
	result := make([]string, len(analyticsBaseTables))
	copy(result, analyticsBaseTables)
	return result
}

// AnalyticsTables returns the physical storage table names for this topology.
func (topology Topology) AnalyticsTables() []string {
	result := make([]string, len(analyticsBaseTables))
	for index, base := range analyticsBaseTables {
		result[index] = topology.StorageTable(base)
	}
	return result
}

// IsAllowedAnalyticsTable reports whether table is one of the physical storage
// tables belonging to this topology.
func (topology Topology) IsAllowedAnalyticsTable(table string) bool {
	for _, base := range analyticsBaseTables {
		if topology.StorageTable(base) == table {
			return true
		}
	}
	return false
}

// IsKnownAnalyticsStorageTable reports whether table is a valid physical storage
// table name under either single-layer (standalone/shared) or replicated layout.
func IsKnownAnalyticsStorageTable(table string) bool {
	for _, base := range analyticsBaseTables {
		if table == base || table == base+"_local" {
			return true
		}
	}
	return false
}
