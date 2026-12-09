package ipdb

import (
	"encoding/binary"
	"errors"
	"fmt"
	"net/netip"
	"sort"
)

// Builder collects inclusive address ranges and produces a Table. Neighbouring
// ranges with the same country are merged and holes are filled with Unknown,
// so the table never answers with a country for space nobody listed.
type Builder struct {
	ranges []sourceRange
}

type sourceRange struct {
	first, last netip.Addr
	country     string
}

// Add records that every address from first to last inclusive belongs to
// country. Both ends must be of the same family.
func (builder *Builder) Add(first, last netip.Addr, country string) error {
	first, last = first.Unmap(), last.Unmap()
	if !first.IsValid() || !last.IsValid() || first.Is4() != last.Is4() || last.Less(first) {
		return fmt.Errorf("invalid range %s-%s", first, last)
	}
	if len(country) != 2 || country[0] < 'A' || country[0] > 'Z' || country[1] < 'A' || country[1] > 'Z' {
		return fmt.Errorf("invalid country %q for %s-%s", country, first, last)
	}
	builder.ranges = append(builder.ranges, sourceRange{first: first, last: last, country: country})
	return nil
}

// Build returns the table, or an error when ranges overlap.
func (builder *Builder) Build(source string) (*Table, error) {
	sort.Slice(builder.ranges, func(left, right int) bool {
		return builder.ranges[left].first.Less(builder.ranges[right].first)
	})
	table := &Table{Source: source, countries: []string{Unknown}}
	countryIndex := map[string]uint8{Unknown: unknownIndex}
	indexOf := func(country string) (uint8, error) {
		if index, ok := countryIndex[country]; ok {
			return index, nil
		}
		if len(table.countries) > 255 {
			return 0, errors.New("more than 256 countries")
		}
		index := uint8(len(table.countries))
		table.countries = append(table.countries, country)
		countryIndex[country] = index
		return index, nil
	}

	// next is the first address the previous range did not cover; an invalid
	// value means the previous range ended at the top of the address space.
	var v4Next, v6Next netip.Addr = netip.IPv4Unspecified(), netip.IPv6Unspecified()
	appendRange := func(start netip.Addr, code uint8) {
		if start.Is4() {
			raw := start.As4()
			value := binary.BigEndian.Uint32(raw[:])
			if count := len(table.v4Codes); count > 0 && table.v4Codes[count-1] == code {
				return
			}
			table.v4Starts = append(table.v4Starts, value)
			table.v4Codes = append(table.v4Codes, code)
			return
		}
		raw := start.As16()
		if count := len(table.v6Codes); count > 0 && table.v6Codes[count-1] == code {
			return
		}
		table.v6High = append(table.v6High, binary.BigEndian.Uint64(raw[:8]))
		table.v6Low = append(table.v6Low, binary.BigEndian.Uint64(raw[8:]))
		table.v6Codes = append(table.v6Codes, code)
	}
	for _, entry := range builder.ranges {
		next := &v6Next
		if entry.first.Is4() {
			next = &v4Next
		}
		if !next.IsValid() || entry.first.Less(*next) {
			return nil, fmt.Errorf("range %s-%s overlaps the previous range", entry.first, entry.last)
		}
		if *next != entry.first {
			appendRange(*next, unknownIndex)
		}
		code, err := indexOf(entry.country)
		if err != nil {
			return nil, err
		}
		appendRange(entry.first, code)
		*next = entry.last.Next()
	}
	// Close each family with Unknown up to the top of its space; with no
	// ranges at all this is the single entry that makes the family searchable.
	if v4Next.IsValid() {
		appendRange(v4Next, unknownIndex)
	}
	if v6Next.IsValid() {
		appendRange(v6Next, unknownIndex)
	}
	return table, nil
}
