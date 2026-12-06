package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	"openrum/internal/chtopology"
	"openrum/internal/migrate"
	"openrum/migrations"
)

func main() {
	if len(os.Args) < 2 || (os.Args[1] != "up" && os.Args[1] != "down" && os.Args[1] != "status") {
		log.Fatal("usage: migrate <up|down|status> [all|postgres|clickhouse]")
	}
	action := os.Args[1]
	target := "all"
	if len(os.Args) > 2 {
		target = os.Args[2]
	}
	if action == "down" && target != "postgres" {
		log.Fatal("down currently requires target postgres")
	}
	if target != "all" && target != "postgres" && target != "clickhouse" {
		log.Fatalf("unknown database %q", target)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if action == "up" && target == "all" {
		if err := runUpAll(ctx); err != nil {
			log.Fatal(err)
		}
		return
	}
	if target == "all" || target == "postgres" {
		if err := runPostgres(ctx, action); err != nil {
			log.Fatal(err)
		}
	}
	if target == "all" || target == "clickhouse" {
		if err := runClickHouse(ctx, action); err != nil {
			log.Fatal(err)
		}
	}
}

func clickHouseOptionsFromEnv() (migrate.ClickHouseOptions, error) {
	mode, err := chtopology.ParseMode(os.Getenv("CLICKHOUSE_TOPOLOGY"))
	if err != nil {
		return migrate.ClickHouseOptions{}, err
	}
	cluster, err := chtopology.ValidateCluster(os.Getenv("CLICKHOUSE_CLUSTER"))
	if err != nil {
		return migrate.ClickHouseOptions{}, err
	}
	return migrate.ClickHouseOptions{Topology: mode, Cluster: cluster}, nil
}

func runUpAll(ctx context.Context) error {
	options, err := clickHouseOptionsFromEnv()
	if err != nil {
		return err
	}
	postgresDB, err := migrate.OpenPostgres(required("POSTGRES_DSN"))
	if err != nil {
		return err
	}
	defer func() { _ = postgresDB.Close() }()
	clickHouseDB, err := migrate.OpenClickHouse(required("CLICKHOUSE_DSN"))
	if err != nil {
		return err
	}
	defer func() { _ = clickHouseDB.Close() }()

	topology, err := migrate.UpAll(ctx, postgresDB, clickHouseDB, migrations.Files, options)
	if err != nil {
		return err
	}
	pgStatus, err := migrate.PostgresStatus(ctx, postgresDB, migrations.Files)
	if err != nil {
		return err
	}
	printStatus("postgres", pgStatus)
	chStatus, err := migrate.ClickHouseStatusWithTopology(ctx, clickHouseDB, migrations.Files, topology)
	if err != nil {
		return err
	}
	printStatus("clickhouse", chStatus)
	return nil
}

func runPostgres(ctx context.Context, action string) error {
	database, err := migrate.OpenPostgres(required("POSTGRES_DSN"))
	if err != nil {
		return err
	}
	defer func() { _ = database.Close() }()
	if action == "down" {
		if err := migrate.PostgresDown(ctx, database, migrations.Files); err != nil {
			return err
		}
	}
	if action == "up" {
		if err := migrate.PostgresUp(ctx, database, migrations.Files); err != nil {
			return err
		}
	}
	status, err := migrate.PostgresStatus(ctx, database, migrations.Files)
	printStatus("postgres", status)
	return err
}

func runClickHouse(ctx context.Context, action string) error {
	options, err := clickHouseOptionsFromEnv()
	if err != nil {
		return err
	}
	database, err := migrate.OpenClickHouse(required("CLICKHOUSE_DSN"))
	if err != nil {
		return err
	}
	defer func() { _ = database.Close() }()
	var topology chtopology.Topology
	if action == "up" {
		topology, err = migrate.ClickHouseUpWithOptions(ctx, database, migrations.Files, options)
		if err != nil {
			return err
		}
	} else {
		topology, err = chtopology.Resolve(ctx, database, options.Topology, options.Cluster)
		if err != nil {
			return err
		}
	}
	status, err := migrate.ClickHouseStatusWithTopology(ctx, database, migrations.Files, topology)
	printStatus("clickhouse", status)
	return err
}

func printStatus(database string, status []migrate.Migration) {
	for _, migration := range status {
		state := "pending"
		if migration.Applied {
			state = "applied"
		}
		fmt.Printf("%s %04d %-8s %s\n", database, migration.Version, state, migration.Name)
	}
}

func required(name string) string {
	value := os.Getenv(name)
	if value == "" {
		log.Fatalf("%s is required", name)
	}
	return value
}
