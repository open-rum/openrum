package migrate

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"

	_ "github.com/jackc/pgx/v5/stdlib"

	"openrum/internal/chtopology"
)

const postgresMigrationAdvisoryLockID int64 = 764680621012

const postgresMigrationTable = `CREATE TABLE IF NOT EXISTS openrum_schema_migrations (
  version BIGINT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`

func OpenPostgres(dsn string) (*sql.DB, error) {
	database, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	return database, nil
}

// WithPostgresAdvisoryLock acquires the shared migration advisory lock on a
// dedicated PostgreSQL connection so concurrent migration runners (for example
// multiple API replicas with OPENRUM_AUTO_MIGRATE=true) serialize both
// PostgreSQL and ClickHouse schema changes.
func WithPostgresAdvisoryLock(ctx context.Context, database *sql.DB, fn func(context.Context, *sql.Conn) error) error {
	connection, err := database.Conn(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = connection.Close() }()
	if _, err := connection.ExecContext(ctx, "SELECT pg_advisory_lock($1)", postgresMigrationAdvisoryLockID); err != nil {
		return fmt.Errorf("lock migrations: %w", err)
	}
	defer connection.ExecContext(context.WithoutCancel(ctx), "SELECT pg_advisory_unlock($1)", postgresMigrationAdvisoryLockID) //nolint:errcheck
	return fn(ctx, connection)
}

func PostgresStatus(ctx context.Context, database *sql.DB, source fs.FS) ([]Migration, error) {
	if _, err := database.ExecContext(ctx, postgresMigrationTable); err != nil {
		return nil, fmt.Errorf("create PostgreSQL migration table: %w", err)
	}
	migrations, err := load(source, "postgres")
	if err != nil {
		return nil, err
	}
	rows, err := database.QueryContext(ctx, "SELECT version FROM openrum_schema_migrations")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	applied := map[int64]bool{}
	for rows.Next() {
		var version int64
		if err := rows.Scan(&version); err != nil {
			return nil, err
		}
		applied[version] = true
	}
	return withApplied(migrations, applied), rows.Err()
}

func PostgresUp(ctx context.Context, database *sql.DB, source fs.FS) error {
	return WithPostgresAdvisoryLock(ctx, database, func(lockCtx context.Context, connection *sql.Conn) error {
		return postgresUpOnConn(lockCtx, connection, source)
	})
}

// UpAll runs idempotent PostgreSQL and ClickHouse migrations sequentially under
// PostgreSQL advisory lock 764680621012 and returns the resolved ClickHouse
// topology.
func UpAll(
	ctx context.Context,
	postgresDB *sql.DB,
	clickHouseDB *sql.DB,
	source fs.FS,
	clickHouseOptions ClickHouseOptions,
) (chtopology.Topology, error) {
	var resolved chtopology.Topology
	err := WithPostgresAdvisoryLock(ctx, postgresDB, func(lockCtx context.Context, connection *sql.Conn) error {
		if err := postgresUpOnConn(lockCtx, connection, source); err != nil {
			return err
		}
		topology, err := ClickHouseUpWithOptions(lockCtx, clickHouseDB, source, clickHouseOptions)
		if err != nil {
			return err
		}
		resolved = topology
		return nil
	})
	return resolved, err
}

func postgresUpOnConn(ctx context.Context, connection *sql.Conn, source fs.FS) error {
	if _, err := connection.ExecContext(ctx, postgresMigrationTable); err != nil {
		return err
	}
	migrations, err := load(source, "postgres")
	if err != nil {
		return err
	}
	for _, migration := range migrations {
		var exists bool
		if err := connection.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM openrum_schema_migrations WHERE version=$1)", migration.Version).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		transaction, err := connection.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := transaction.ExecContext(ctx, migration.SQL); err != nil {
			_ = transaction.Rollback()
			return fmt.Errorf("apply PostgreSQL migration %s: %w", migration.Name, err)
		}
		if _, err := transaction.ExecContext(ctx, "INSERT INTO openrum_schema_migrations (version, name) VALUES ($1, $2)", migration.Version, migration.Name); err != nil {
			_ = transaction.Rollback()
			return err
		}
		if err := transaction.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func PostgresDown(ctx context.Context, database *sql.DB, source fs.FS) error {
	return WithPostgresAdvisoryLock(ctx, database, func(lockCtx context.Context, connection *sql.Conn) error {
		if _, err := connection.ExecContext(lockCtx, postgresMigrationTable); err != nil {
			return err
		}
		var version int64
		if err := connection.QueryRowContext(lockCtx, "SELECT version FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1").Scan(&version); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			return err
		}
		downMigrations, err := loadDown(source, "postgres")
		if err != nil {
			return err
		}
		var selected *Migration
		for index := range downMigrations {
			if downMigrations[index].Version == version {
				selected = &downMigrations[index]
				break
			}
		}
		if selected == nil {
			return fmt.Errorf("PostgreSQL migration %04d has no down migration", version)
		}

		transaction, err := connection.BeginTx(lockCtx, nil)
		if err != nil {
			return err
		}
		if _, err := transaction.ExecContext(lockCtx, selected.SQL); err != nil {
			_ = transaction.Rollback()
			return fmt.Errorf("revert PostgreSQL migration %s: %w", selected.Name, err)
		}
		if _, err := transaction.ExecContext(lockCtx, "DELETE FROM openrum_schema_migrations WHERE version=$1", version); err != nil {
			_ = transaction.Rollback()
			return err
		}
		return transaction.Commit()
	})
}
