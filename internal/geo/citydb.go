package geo

import (
	"fmt"
	"math"
	"net"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/oschwald/maxminddb-golang"
)

const (
	cityCacheCapacity = 8192
	cityCacheTTL      = 5 * time.Minute
	maxCityLength     = 128
)

// Location holds resolved geographic coordinates and labels for a client IP.
// When only a country database is active, City is empty and Latitude/Longitude are 0.
type Location struct {
	Country   string
	City      string
	Latitude  float32
	Longitude float32
}

// HasCoordinates reports whether valid non-zero geographic coordinates are set.
func (loc Location) HasCoordinates() bool {
	return ValidCoordinates(loc.Latitude, loc.Longitude)
}

// ValidCoordinates checks that lat/lon lie within Earth bounds and are not (0, 0).
func ValidCoordinates(lat, lon float32) bool {
	if math.IsNaN(float64(lat)) || math.IsNaN(float64(lon)) || math.IsInf(float64(lat), 0) || math.IsInf(float64(lon), 0) {
		return false
	}
	if lat == 0 && lon == 0 {
		return false
	}
	return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
}

// NormalizeCity trims and caps city names so storage stays bounded.
func NormalizeCity(candidate string) string {
	cleaned := strings.TrimSpace(candidate)
	if len(cleaned) > maxCityLength {
		cleaned = cleaned[:maxCityLength]
	}
	return cleaned
}

// CityLookup maps a public IP address to its country, city, and coordinates.
type CityLookup interface {
	Location(address netip.Addr) Location
}

type mmdbCityRecord struct {
	Country struct {
		ISOCode string `maxminddb:"iso_code"`
	} `maxminddb:"country"`
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Location struct {
		Latitude  float64 `maxminddb:"latitude"`
		Longitude float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
}

type cityCacheEntry struct {
	value     Location
	expiresAt time.Time
}

// MMDBCityLookup reads a MaxMind GeoLite2-City or DB-IP City Lite .mmdb file via mmap
// with a bounded in-memory cache so repeated events from the same IP avoid tree walks.
type MMDBCityLookup struct {
	reader *maxminddb.Reader

	mu    sync.RWMutex
	cache map[netip.Addr]cityCacheEntry
}

// OpenCityMMDB opens an optional .mmdb city database using mmap.
func OpenCityMMDB(path string) (*MMDBCityLookup, error) {
	reader, err := maxminddb.Open(strings.TrimSpace(path))
	if err != nil {
		return nil, fmt.Errorf("open city geoip database %q: %w", path, err)
	}
	return &MMDBCityLookup{
		reader: reader,
		cache:  make(map[netip.Addr]cityCacheEntry, 1024),
	}, nil
}

// Close unmaps the underlying .mmdb file.
func (lookup *MMDBCityLookup) Close() error {
	if lookup == nil || lookup.reader == nil {
		return nil
	}
	return lookup.reader.Close()
}

// Metadata returns the underlying database type description for startup logging.
func (lookup *MMDBCityLookup) DatabaseType() string {
	if lookup == nil || lookup.reader == nil {
		return ""
	}
	return lookup.reader.Metadata.DatabaseType
}

// Location resolves country, city, and coordinates for address.
func (lookup *MMDBCityLookup) Location(address netip.Addr) Location {
	if lookup == nil || lookup.reader == nil || !address.IsValid() {
		return Location{Country: Unknown}
	}
	address = address.Unmap()
	now := time.Now()
	lookup.mu.RLock()
	if entry, ok := lookup.cache[address]; ok && now.Before(entry.expiresAt) {
		lookup.mu.RUnlock()
		return entry.value
	}
	lookup.mu.RUnlock()

	var record mmdbCityRecord
	result := Location{Country: Unknown}
	if err := lookup.reader.Lookup(net.IP(address.AsSlice()), &record); err == nil {
		result.Country = Normalize(record.Country.ISOCode)
		result.City = NormalizeCity(record.City.Names["en"])
		lat := float32(record.Location.Latitude)
		lon := float32(record.Location.Longitude)
		if ValidCoordinates(lat, lon) {
			result.Latitude = lat
			result.Longitude = lon
		}
	}

	lookup.mu.Lock()
	if len(lookup.cache) >= cityCacheCapacity {
		clear(lookup.cache)
	}
	lookup.cache[address] = cityCacheEntry{value: result, expiresAt: now.Add(cityCacheTTL)}
	lookup.mu.Unlock()
	return result
}
