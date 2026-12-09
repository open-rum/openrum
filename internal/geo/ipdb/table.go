// Package ipdb maps an IP address to the country it is allocated to, from a
// table compiled into the binary.
//
// The table is built from DB-IP's IP to Country Lite database, which is
// published under CC BY 4.0 and may therefore ship inside the image; see
// NOTICE at the repository root. Shipping it means a deployment resolves
// countries with no download, no licence key and no network access, which is
// what lets an offline or air-gapped installation work without extra steps.
//
// Only Ingest imports this package. Every other service stays free of the
// embedded table, so it costs nothing where it is not used.
package ipdb

import (
	"encoding/binary"
	"net/netip"
)

// Unknown is the code stored when an address has no country: private, reserved
// and unallocated space all resolve to it.
const Unknown = "ZZ"

// Table is an immutable, sorted list of range starts per address family. Each
// range runs to the next start, so a lookup is a single binary search over
// flat slices: it takes no lock and allocates nothing, which keeps it safe to
// call from every Ingest request concurrently.
type Table struct {
	// Source names the upstream release the table was built from.
	Source string

	countries []string
	v4Starts  []uint32
	v4Codes   []uint8
	v6High    []uint64
	v6Low     []uint64
	v6Codes   []uint8
}

// Country returns the alpha-2 code the address is allocated to, or Unknown.
// IPv4-mapped IPv6 addresses are looked up as IPv4.
func (table *Table) Country(address netip.Addr) string {
	if table == nil || !address.IsValid() {
		return Unknown
	}
	address = address.Unmap()
	if address.Is4() {
		raw := address.As4()
		value := binary.BigEndian.Uint32(raw[:])
		// Find the last start not above value. v4Starts[0] is 0, so the
		// answer always exists.
		low, high := 0, len(table.v4Starts)
		for low < high {
			middle := int(uint(low+high) >> 1)
			if table.v4Starts[middle] <= value {
				low = middle + 1
			} else {
				high = middle
			}
		}
		return table.countries[table.v4Codes[low-1]]
	}
	raw := address.As16()
	valueHigh := binary.BigEndian.Uint64(raw[:8])
	valueLow := binary.BigEndian.Uint64(raw[8:])
	low, high := 0, len(table.v6High)
	for low < high {
		middle := int(uint(low+high) >> 1)
		startHigh := table.v6High[middle]
		if startHigh < valueHigh || (startHigh == valueHigh && table.v6Low[middle] <= valueLow) {
			low = middle + 1
		} else {
			high = middle
		}
	}
	return table.countries[table.v6Codes[low-1]]
}

// Ranges reports how many IPv4 and IPv6 ranges the table holds.
func (table *Table) Ranges() (ipv4, ipv6 int) {
	return len(table.v4Starts), len(table.v6High)
}

// MemoryBytes approximates the heap the table's slices occupy.
func (table *Table) MemoryBytes() int {
	return len(table.v4Starts)*4 + len(table.v4Codes) + len(table.v6High)*8 + len(table.v6Low)*8 + len(table.v6Codes)
}
