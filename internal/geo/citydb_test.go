package geo

import (
	"math"
	"net/http"
	"net/netip"
	"testing"
)

type stubCountryLookup map[string]string

func (s stubCountryLookup) Country(address netip.Addr) string {
	return s[address.String()]
}

type stubCityLookup map[string]Location

func (s stubCityLookup) Location(address netip.Addr) Location {
	if loc, ok := s[address.String()]; ok {
		return loc
	}
	return Location{Country: Unknown}
}

func TestValidCoordinates(t *testing.T) {
	if ValidCoordinates(0, 0) {
		t.Fatal("expected (0, 0) to be treated as unset")
	}
	if ValidCoordinates(95, 10) || ValidCoordinates(10, -181) {
		t.Fatal("expected out-of-range coordinates to fail")
	}
	if ValidCoordinates(float32(math.NaN()), 10) || ValidCoordinates(10, float32(math.Inf(1))) {
		t.Fatal("expected NaN/Inf coordinates to fail")
	}
	if !ValidCoordinates(31.2304, 121.4737) {
		t.Fatal("expected valid Shanghai coordinates to pass")
	}
}

func TestResolverLocationPrefersHeaderCountryAndOptionalCityCoords(t *testing.T) {
	resolver, err := New("CF-IPCountry", []string{"10.0.0.0/8"})
	if err != nil {
		t.Fatal(err)
	}
	resolver.WithLookup(stubCountryLookup{"203.0.113.10": "JP"})
	resolver.WithCityLookup(stubCityLookup{
		"203.0.113.10": {Country: "CN", City: "Shanghai", Latitude: 31.2304, Longitude: 121.4737},
	})

	headers := http.Header{}
	headers.Set("CF-IPCountry", "SG")

	loc := resolver.Location("10.1.2.3:443", "203.0.113.10", headers)
	if loc.Country != "SG" {
		t.Fatalf("expected trusted header country SG, got %q", loc.Country)
	}
	if loc.City != "Shanghai" || !loc.HasCoordinates() {
		t.Fatalf("expected city coordinates to be populated, got %+v", loc)
	}

	// Private IP must never leak city lookup results.
	privateLoc := resolver.Location("10.1.2.3:443", "192.168.1.5", http.Header{})
	if privateLoc.Country != Unknown || privateLoc.City != "" || privateLoc.HasCoordinates() {
		t.Fatalf("expected unknown location for private IP, got %+v", privateLoc)
	}
}

func TestOpenCityMMDBMissingFileReturnsError(t *testing.T) {
	if _, err := OpenCityMMDB("/nonexistent/path/GeoLite2-City.mmdb"); err == nil {
		t.Fatal("expected error opening missing mmdb file")
	}
}
