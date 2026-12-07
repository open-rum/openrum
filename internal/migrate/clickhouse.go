package migrate

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"strings"
	"text/template"

	_ "github.com/ClickHouse/clickhouse-go/v2"

	"openrum/internal/chtopology"
)

// ClickHouseOptions configures how ClickHouse migrations resolve topology.
// Empty fields default to auto-detection and chtopology.DefaultCluster.
type ClickHouseOptions struct {
	Topology chtopology.Mode
	Cluster  string
}

type clickHouseTemplateData struct {
	Replicated        bool
	Standalone        bool
	Cluster           string
	OnCluster         string
	LocalSuffix       string
	AggregatingEngine string
	MergeTreeEngine   string
}

func clickHouseMigrationTableSQL(topology chtopology.Topology) string {
	return fmt.Sprintf(`CREATE TABLE IF NOT EXISTS openrum_schema_migrations (
  version UInt64,
  name String,
  applied_at DateTime64(3) DEFAULT now64(3)
) ENGINE = %s ORDER BY version`, topology.MigrationTableEngine())
}

// RenderClickHouseSQL renders a ClickHouse migration template for the resolved topology.
func RenderClickHouseSQL(name, source string, topology chtopology.Topology) (string, error) {
	parsed, err := template.New(name).Funcs(template.FuncMap{
		"replacingEngine": topology.ReplacingEngine,
	}).Option("missingkey=error").Parse(source)
	if err != nil {
		return "", fmt.Errorf("parse ClickHouse migration %s template: %w", name, err)
	}
	data := clickHouseTemplateData{
		Replicated:        topology.IsReplicated(),
		Standalone:        topology.Mode == chtopology.ModeStandalone,
		Cluster:           topology.Cluster,
		OnCluster:         topology.OnClusterClause(),
		LocalSuffix:       topology.LocalSuffix(),
		AggregatingEngine: topology.AggregatingEngine(),
		MergeTreeEngine:   topology.MergeTreeEngine(),
	}
	var buffer bytes.Buffer
	if err := parsed.Execute(&buffer, data); err != nil {
		return "", fmt.Errorf("render ClickHouse migration %s: %w", name, err)
	}
	return strings.TrimSpace(buffer.String()), nil
}

func OpenClickHouse(dsn string) (*sql.DB, error) {
	database, err := sql.Open("clickhouse", dsn)
	if err != nil {
		return nil, err
	}
	return database, nil
}

func ClickHouseStatus(ctx context.Context, database *sql.DB, source fs.FS) ([]Migration, error) {
	topology, err := chtopology.Resolve(ctx, database, chtopology.ModeAuto, chtopology.DefaultCluster)
	if err != nil {
		return nil, err
	}
	return ClickHouseStatusWithTopology(ctx, database, source, topology)
}

func ClickHouseStatusWithOptions(ctx context.Context, database *sql.DB, source fs.FS, options ClickHouseOptions) ([]Migration, error) {
	topology, err := chtopology.Resolve(ctx, database, options.Topology, options.Cluster)
	if err != nil {
		return nil, err
	}
	return ClickHouseStatusWithTopology(ctx, database, source, topology)
}

func ClickHouseStatusWithTopology(ctx context.Context, database *sql.DB, source fs.FS, topology chtopology.Topology) ([]Migration, error) {
	if _, err := database.ExecContext(ctx, clickHouseMigrationTableSQL(topology)); err != nil {
		return nil, fmt.Errorf("create ClickHouse migration table: %w", err)
	}
	migrations, err := load(source, "clickhouse")
	if err != nil {
		return nil, err
	}
	rows, err := database.QueryContext(ctx, "SELECT DISTINCT version FROM openrum_schema_migrations")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	applied := map[int64]bool{}
	for rows.Next() {
		var version uint64
		if err := rows.Scan(&version); err != nil {
			return nil, err
		}
		applied[int64(version)] = true
	}
	return withApplied(migrations, applied), rows.Err()
}

func ClickHouseUp(ctx context.Context, database *sql.DB, source fs.FS) error {
	_, err := ClickHouseUpWithOptions(ctx, database, source, ClickHouseOptions{
		Topology: chtopology.ModeAuto,
		Cluster:  chtopology.DefaultCluster,
	})
	return err
}

func ClickHouseUpWithOptions(ctx context.Context, database *sql.DB, source fs.FS, options ClickHouseOptions) (chtopology.Topology, error) {
	topology, err := chtopology.Resolve(ctx, database, options.Topology, options.Cluster)
	if err != nil {
		return chtopology.Topology{}, err
	}
	if err := ClickHouseUpWithTopology(ctx, database, source, topology); err != nil {
		return chtopology.Topology{}, err
	}
	return topology, nil
}

func ClickHouseUpWithTopology(ctx context.Context, database *sql.DB, source fs.FS, topology chtopology.Topology) error {
	if _, err := database.ExecContext(ctx, clickHouseMigrationTableSQL(topology)); err != nil {
		return err
	}
	migrations, err := load(source, "clickhouse")
	if err != nil {
		return err
	}
	for _, migration := range migrations {
		var count uint64
		if err := database.QueryRowContext(ctx, "SELECT count() FROM openrum_schema_migrations WHERE version = ?", migration.Version).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			continue
		}
		rendered, err := RenderClickHouseSQL(migration.Name, migration.SQL, topology)
		if err != nil {
			return err
		}
		for _, statement := range splitClickHouseStatements(rendered) {
			if _, err := database.ExecContext(ctx, statement); err != nil {
				return fmt.Errorf("apply ClickHouse migration %s: %w", migration.Name, err)
			}
		}
		if _, err := database.ExecContext(ctx, "INSERT INTO openrum_schema_migrations (version, name) VALUES (?, ?)", migration.Version, migration.Name); err != nil {
			return err
		}
	}
	return nil
}

func splitClickHouseStatements(source string) []string {
	statements := make([]string, 0, 4)
	start := 0
	quote := rune(0)
	escaped := false
	inLineComment := false
	inBlockComment := false
	runes := []rune(source)
	for index, current := range runes {
		next := rune(0)
		if index+1 < len(runes) {
			next = runes[index+1]
		}
		if inLineComment {
			if current == '\n' {
				inLineComment = false
			}
			continue
		}
		if inBlockComment {
			if current == '*' && next == '/' {
				inBlockComment = false
			}
			continue
		}
		if quote != 0 {
			if escaped {
				escaped = false
				continue
			}
			if current == '\\' {
				escaped = true
				continue
			}
			if current == quote {
				quote = 0
			}
			continue
		}
		if current == '-' && next == '-' {
			inLineComment = true
			continue
		}
		if current == '/' && next == '*' {
			inBlockComment = true
			continue
		}
		if current == '\'' || current == '"' || current == '`' {
			quote = current
			continue
		}
		if current == ';' {
			if statement := strings.TrimSpace(string(runes[start:index])); statement != "" {
				statements = append(statements, statement)
			}
			start = index + 1
		}
	}
	if statement := strings.TrimSpace(string(runes[start:])); statement != "" {
		statements = append(statements, statement)
	}
	return statements
}
