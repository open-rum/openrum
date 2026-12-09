// Command geoip-update rebuilds the country table compiled into Ingest from
// DB-IP's IP to Country Lite CSV.
//
// It runs when a release is prepared, never at deploy or start-up time:
//
//	go run ./internal/geo/ipdb/cmd/geoip-update            # this month's release
//	go run ./internal/geo/ipdb/cmd/geoip-update -month 2026-11
//	go run ./internal/geo/ipdb/cmd/geoip-update -csv dbip-country-lite-2026-12.csv.gz
//
// The database is licensed under CC BY 4.0 by DB-IP (https://db-ip.com); keep
// the attribution in NOTICE when updating it.
package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/csv"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"openrum/internal/geo/ipdb"
)

var monthPattern = regexp.MustCompile(`\d{4}-\d{2}`)

func main() {
	month := flag.String("month", time.Now().UTC().Format("2006-01"), "DB-IP release month to download (YYYY-MM)")
	input := flag.String("csv", "", "read a downloaded dbip-country-lite CSV (.csv or .csv.gz) instead of downloading")
	output := flag.String("out", filepath.Join("internal", "geo", "ipdb", ipdb.EmbeddedFile), "table file to write")
	flag.Parse()
	if err := run(*month, *input, *output); err != nil {
		fmt.Fprintln(os.Stderr, "geoip-update:", err)
		os.Exit(1)
	}
}

func run(month, input, output string) error {
	var raw []byte
	var err error
	if input != "" {
		raw, err = os.ReadFile(input)
		if found := monthPattern.FindString(filepath.Base(input)); found != "" {
			month = found
		}
	} else {
		raw, err = download(month)
	}
	if err != nil {
		return err
	}
	if len(raw) > 2 && raw[0] == 0x1f && raw[1] == 0x8b {
		reader, err := gzip.NewReader(bytes.NewReader(raw))
		if err != nil {
			return err
		}
		if raw, err = io.ReadAll(reader); err != nil {
			return err
		}
	}
	builder := &ipdb.Builder{}
	records := csv.NewReader(bytes.NewReader(raw))
	records.FieldsPerRecord = 3
	for {
		record, err := records.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		first, err := netip.ParseAddr(record[0])
		if err != nil {
			return err
		}
		last, err := netip.ParseAddr(record[1])
		if err != nil {
			return err
		}
		if err := builder.Add(first, last, record[2]); err != nil {
			return err
		}
	}
	table, err := builder.Build("DB-IP IP to Country Lite " + month)
	if err != nil {
		return err
	}
	var encoded bytes.Buffer
	if err := ipdb.Encode(&encoded, table); err != nil {
		return err
	}
	if _, err := ipdb.Decode(encoded.Bytes()); err != nil {
		return fmt.Errorf("round trip: %w", err)
	}
	if err := os.WriteFile(output, encoded.Bytes(), 0o644); err != nil {
		return err
	}
	ipv4, ipv6 := table.Ranges()
	fmt.Printf("wrote %s: %s, %d IPv4 + %d IPv6 ranges, %d bytes\n", output, table.Source, ipv4, ipv6, encoded.Len())
	return nil
}

func download(month string) ([]byte, error) {
	if !monthPattern.MatchString(month) {
		return nil, fmt.Errorf("month %q must look like 2026-12", month)
	}
	url := "https://download.db-ip.com/free/dbip-country-lite-" + month + ".csv.gz"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: %s", url, response.Status)
	}
	return io.ReadAll(io.LimitReader(response.Body, 256<<20))
}
