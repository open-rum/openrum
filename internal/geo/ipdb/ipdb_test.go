package ipdb

import (
	"bytes"
	"net/netip"
	"testing"
)

func mustBuild(t *testing.T, ranges ...[3]string) *Table {
	t.Helper()
	builder := &Builder{}
	for _, entry := range ranges {
		if err := builder.Add(netip.MustParseAddr(entry[0]), netip.MustParseAddr(entry[1]), entry[2]); err != nil {
			t.Fatalf("add %v: %v", entry, err)
		}
	}
	table, err := builder.Build("test")
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	return table
}

func TestTableAnswersUnknownForSpaceNobodyListed(t *testing.T) {
	table := mustBuild(t,
		[3]string{"1.0.0.0", "1.0.0.255", "AU"},
		[3]string{"1.0.1.0", "1.0.3.255", "CN"},
		[3]string{"1.0.4.0", "1.0.7.255", "CN"},
		[3]string{"9.0.0.0", "9.255.255.255", "US"},
		[3]string{"2001:db8::", "2001:db8::ffff", "JP"},
		[3]string{"2001:db8::1:0", "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff", "DE"},
	)
	for address, want := range map[string]string{
		"0.0.0.1":         Unknown,
		"1.0.0.0":         "AU",
		"1.0.0.255":       "AU",
		"1.0.1.0":         "CN",
		"1.0.7.255":       "CN",
		"1.0.8.0":         Unknown,
		"9.1.2.3":         "US",
		"10.0.0.1":        Unknown,
		"255.255.255.255": Unknown,
		"::ffff:9.1.2.3":  "US",
		"::1":             Unknown,
		"2001:db8::":      "JP",
		"2001:db8::ffff":  "JP",
		"2001:db8::1:0":   "DE",
		"2001:db8:ffff::": "DE",
		"2001:db9::":      Unknown,
		"ffff::":          Unknown,
	} {
		if got := table.Country(netip.MustParseAddr(address)); got != want {
			t.Errorf("Country(%s)=%q, want %q", address, got, want)
		}
	}
	// Contiguous ranges of one country collapse into one entry, so the table
	// grows with country changes rather than with upstream row count.
	if ipv4, _ := table.Ranges(); ipv4 != 6 {
		t.Errorf("ipv4 ranges = %d, want 6", ipv4)
	}
	if got := table.Country(netip.Addr{}); got != Unknown {
		t.Errorf("invalid address resolved %q", got)
	}
}

func TestBuilderRejectsOverlapsAndMalformedRanges(t *testing.T) {
	builder := &Builder{}
	_ = builder.Add(netip.MustParseAddr("1.0.0.0"), netip.MustParseAddr("1.0.0.255"), "AU")
	_ = builder.Add(netip.MustParseAddr("1.0.0.128"), netip.MustParseAddr("1.0.1.0"), "CN")
	if _, err := builder.Build("test"); err == nil {
		t.Fatal("overlapping ranges must be rejected")
	}
	for _, entry := range [][3]string{
		{"1.0.0.9", "1.0.0.1", "AU"},
		{"1.0.0.0", "::1", "AU"},
		{"1.0.0.0", "1.0.0.1", "au"},
		{"1.0.0.0", "1.0.0.1", "AUS"},
	} {
		if err := (&Builder{}).Add(netip.MustParseAddr(entry[0]), netip.MustParseAddr(entry[1]), entry[2]); err == nil {
			t.Errorf("Add(%v) accepted a malformed range", entry)
		}
	}
}

func TestEncodedTableRoundTripsAndRejectsCorruption(t *testing.T) {
	table := mustBuild(t,
		[3]string{"1.0.0.0", "1.0.0.255", "AU"},
		[3]string{"2001:db8::", "2001:db8::ffff", "JP"},
		[3]string{"2001:db8::1:0", "2001:db8::1:ffff", "DE"},
		[3]string{"2001:db9::", "2001:db9::ffff", "FR"},
	)
	var encoded bytes.Buffer
	if err := Encode(&encoded, table); err != nil {
		t.Fatalf("encode: %v", err)
	}
	decoded, err := Decode(encoded.Bytes())
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	for _, address := range []string{"1.0.0.7", "1.0.1.0", "2001:db8::5", "2001:db8::1:5", "2001:db9::1", "2001:dba::"} {
		addr := netip.MustParseAddr(address)
		if decoded.Country(addr) != table.Country(addr) {
			t.Errorf("%s: decoded %q, built %q", address, decoded.Country(addr), table.Country(addr))
		}
	}
	if decoded.Source != "test" {
		t.Errorf("source = %q", decoded.Source)
	}
	for name, data := range map[string][]byte{
		"empty":     nil,
		"not gzip":  []byte("OPENRUM-IPDB-1\n"),
		"truncated": encoded.Bytes()[:encoded.Len()/2],
	} {
		if _, err := Decode(data); err == nil {
			t.Errorf("%s: corrupt table decoded", name)
		}
	}
}

func TestEmbeddedTableResolvesWellKnownAddresses(t *testing.T) {
	table, err := Embedded()
	if err != nil {
		t.Fatalf("embedded table: %v", err)
	}
	ipv4, ipv6 := table.Ranges()
	if ipv4 < 100_000 || ipv6 < 100_000 {
		t.Fatalf("embedded table looks truncated: %d IPv4, %d IPv6 ranges", ipv4, ipv6)
	}
	// Allocations that have not moved in decades, so a monthly refresh does
	// not turn this into a flaky test.
	for address, want := range map[string]string{
		"1.0.1.1":              "CN",
		"10.1.2.3":             Unknown,
		"127.0.0.1":            Unknown,
		"192.168.1.1":          Unknown,
		"::1":                  Unknown,
		"fe80::1":              Unknown,
		"2001:da8::1":          "CN",
		"::ffff:1.0.1.1":       "CN",
		"2400:cb00:2049:1::1":  "US",
		"2a00:1450:4001:80b::": "",
	} {
		got := table.Country(netip.MustParseAddr(address))
		if want == "" {
			if len(got) != 2 || got == Unknown {
				t.Errorf("Country(%s)=%q, want a country", address, got)
			}
			continue
		}
		if got != want {
			t.Errorf("Country(%s)=%q, want %q", address, got, want)
		}
	}
}

func TestLookupDoesNotAllocate(t *testing.T) {
	table, err := Embedded()
	if err != nil {
		t.Fatalf("embedded table: %v", err)
	}
	v4, v6 := netip.MustParseAddr("8.8.8.8"), netip.MustParseAddr("2001:4860:4860::8888")
	if allocations := testing.AllocsPerRun(1000, func() {
		_ = table.Country(v4)
		_ = table.Country(v6)
	}); allocations != 0 {
		t.Fatalf("lookup allocated %.1f times per run", allocations)
	}
}

func BenchmarkEmbeddedLookup(b *testing.B) {
	table, err := Embedded()
	if err != nil {
		b.Fatal(err)
	}
	addresses := []netip.Addr{
		netip.MustParseAddr("8.8.8.8"), netip.MustParseAddr("1.0.1.1"),
		netip.MustParseAddr("203.0.113.10"), netip.MustParseAddr("2001:4860:4860::8888"),
	}
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		index := 0
		for pb.Next() {
			_ = table.Country(addresses[index&3])
			index++
		}
	})
}

func BenchmarkDecodeEmbedded(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		if _, err := Decode(embedded); err != nil {
			b.Fatal(err)
		}
	}
}
