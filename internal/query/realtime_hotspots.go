package query

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

type landAnchor struct {
	lat float64
	lon float64
}

// countryHotspots provides verified on-land population/tech hubs for countries so
// deployments without a City GeoIP database still render natural, deterministic
// geographic points that never land in water or jump between refreshes.
var countryHotspots = map[string][]landAnchor{
	"CN": {
		{31.23, 121.47}, // Shanghai
		{39.90, 116.40}, // Beijing
		{22.54, 114.06}, // Shenzhen
		{23.13, 113.26}, // Guangzhou
		{30.27, 120.15}, // Hangzhou
		{30.57, 104.07}, // Chengdu
		{32.06, 118.80}, // Nanjing
		{30.59, 114.31}, // Wuhan
	},
	"US": {
		{40.71, -74.01},  // New York
		{37.77, -122.42}, // San Francisco
		{47.61, -122.33}, // Seattle
		{41.88, -87.63},  // Chicago
		{32.78, -96.80},  // Dallas
		{34.05, -118.24}, // Los Angeles
		{30.27, -97.74},  // Austin
		{42.36, -71.06},  // Boston
	},
	"JP": {
		{35.68, 139.69}, // Tokyo
		{34.69, 135.50}, // Osaka
		{35.18, 136.91}, // Nagoya
		{33.59, 130.40}, // Fukuoka
		{43.06, 141.35}, // Sapporo
	},
	"DE": {
		{50.11, 8.68},  // Frankfurt
		{52.52, 13.40}, // Berlin
		{48.14, 11.58}, // Munich
		{53.55, 9.99},  // Hamburg
		{51.23, 6.77},  // Dusseldorf
	},
	"GB": {
		{51.51, -0.13}, // London
		{53.48, -2.24}, // Manchester
		{55.95, -3.19}, // Edinburgh
		{52.49, -1.90}, // Birmingham
		{51.45, -2.59}, // Bristol
	},
	"FR": {
		{48.86, 2.35},  // Paris
		{45.76, 4.84},  // Lyon
		{43.30, 5.37},  // Marseille
		{43.60, 1.44},  // Toulouse
		{44.84, -0.58}, // Bordeaux
	},
	"IN": {
		{12.97, 77.59}, // Bengaluru
		{19.08, 72.88}, // Mumbai
		{28.61, 77.21}, // Delhi
		{17.39, 78.49}, // Hyderabad
		{13.08, 80.27}, // Chennai
		{18.52, 73.86}, // Pune
	},
	"BR": {
		{-23.55, -46.63}, // Sao Paulo
		{-22.91, -43.17}, // Rio de Janeiro
		{-15.79, -47.88}, // Brasilia
		{-19.92, -43.94}, // Belo Horizonte
		{-25.43, -49.27}, // Curitiba
	},
	"CA": {
		{43.65, -79.38},  // Toronto
		{49.28, -123.12}, // Vancouver
		{45.50, -73.57},  // Montreal
		{51.05, -114.07}, // Calgary
		{45.42, -75.70},  // Ottawa
	},
	"AU": {
		{-33.87, 151.21}, // Sydney
		{-37.81, 144.96}, // Melbourne
		{-27.47, 153.03}, // Brisbane
		{-31.95, 115.86}, // Perth
		{-34.93, 138.60}, // Adelaide
	},
	"KR": {
		{37.57, 126.98}, // Seoul
		{35.18, 129.08}, // Busan
		{37.40, 127.11}, // Pangyo/Seongnam
	},
	"RU": {
		{55.76, 37.62}, // Moscow
		{59.93, 30.36}, // Saint Petersburg
		{55.01, 82.93}, // Novosibirsk
		{56.84, 60.61}, // Yekaterinburg
	},
	"ES": {
		{40.42, -3.70}, // Madrid
		{41.39, 2.17},  // Barcelona
		{39.47, -0.38}, // Valencia
	},
	"IT": {
		{45.46, 9.19},  // Milan
		{41.90, 12.50}, // Rome
		{44.49, 11.34}, // Bologna
	},
	"NL": {
		{52.37, 4.90}, // Amsterdam
		{51.92, 4.48}, // Rotterdam
		{52.09, 5.12}, // Utrecht
	},
	"PL": {
		{52.23, 21.01}, // Warsaw
		{50.06, 19.94}, // Krakow
		{51.11, 17.04}, // Wroclaw
	},
	"MX": {
		{19.43, -99.13},  // Mexico City
		{20.66, -103.35}, // Guadalajara
		{25.69, -100.32}, // Monterrey
	},
	"ID": {
		{-6.21, 106.85}, // Jakarta
		{-7.25, 112.75}, // Surabaya
		{-6.91, 107.61}, // Bandung
	},
	"TR": {
		{41.01, 28.98}, // Istanbul
		{39.93, 32.86}, // Ankara
		{38.42, 27.14}, // Izmir
	},
	"VN": {
		{10.82, 106.63}, // Ho Chi Minh City
		{21.03, 105.85}, // Hanoi
	},
	"TW": {
		{25.03, 121.57}, // Taipei
		{24.15, 120.67}, // Taichung
		{22.63, 120.30}, // Kaohsiung
	},
	"HK": {{22.32, 114.17}},
	"MO": {{22.20, 113.54}},
	"SG": {{1.35, 103.82}},
	"MY": {{3.14, 101.69}, {5.41, 100.33}},
	"TH": {{13.76, 100.50}, {18.79, 98.98}},
	"PH": {{14.60, 120.98}, {10.32, 123.89}},
	"NZ": {{-36.85, 174.76}, {-41.29, 174.78}},
	"SE": {{59.33, 18.07}, {57.71, 11.97}},
	"NO": {{59.91, 10.75}, {60.39, 5.32}},
	"DK": {{55.68, 12.57}},
	"FI": {{60.17, 24.94}},
	"CH": {{47.37, 8.54}, {46.20, 6.14}},
	"AT": {{48.21, 16.37}},
	"BE": {{50.85, 4.35}},
	"IE": {{53.35, -6.26}},
	"PT": {{38.72, -9.14}, {41.15, -8.63}},
	"CZ": {{50.08, 14.44}},
	"RO": {{44.43, 26.10}},
	"HU": {{47.50, 19.04}},
	"GR": {{37.98, 23.73}},
	"UA": {{50.45, 30.52}},
	"IL": {{32.09, 34.78}},
	"AE": {{25.20, 55.27}, {24.45, 54.38}},
	"SA": {{24.71, 46.68}, {21.49, 39.19}},
	"EG": {{30.04, 31.24}},
	"ZA": {{-26.20, 28.05}, {-33.92, 18.42}},
	"NG": {{6.52, 3.38}, {9.06, 7.49}},
	"KE": {{-1.29, 36.82}},
	"MA": {{33.57, -7.59}},
	"AR": {{-34.60, -58.38}, {-31.42, -64.19}},
	"CL": {{-33.45, -70.67}},
	"CO": {{4.71, -74.07}, {6.24, -75.58}},
	"PE": {{-12.05, -77.04}},
	"UY": {{-34.90, -56.16}},
	"CR": {{9.93, -84.09}},
	"PA": {{8.98, -79.52}},
	"PK": {{24.86, 67.00}, {31.52, 74.36}},
	"BD": {{23.81, 90.41}},
	"LK": {{6.93, 79.86}},
	"NP": {{27.72, 85.32}},
	"KZ": {{43.24, 76.89}, {51.16, 71.47}},
	"UZ": {{41.30, 69.24}},
	"BG": {{42.70, 23.32}},
	"HR": {{45.81, 15.98}},
	"RS": {{44.79, 20.45}},
	"SK": {{48.15, 17.11}},
	"SI": {{46.06, 14.51}},
	"LT": {{54.69, 25.28}},
	"LV": {{56.95, 24.11}},
	"EE": {{59.44, 24.75}},
	"IS": {{64.15, -21.94}},
	"LU": {{49.61, 6.13}},
	"QA": {{25.29, 51.53}},
	"KW": {{29.38, 47.98}},
	"OM": {{23.59, 58.41}},
	"JO": {{31.95, 35.91}},
	"EC": {{-0.18, -78.47}},
	"BO": {{-16.50, -68.15}},
	"PY": {{-25.26, -57.58}},
	"DO": {{18.49, -69.93}},
	"GT": {{14.63, -90.51}},
	"GH": {{5.60, -0.19}},
	"TZ": {{-6.79, 39.21}},
	"ET": {{9.03, 38.74}},
	"KH": {{11.56, 104.92}},
	"MM": {{16.87, 96.20}},
	"LA": {{17.97, 102.63}},
	"MN": {{47.89, 106.91}},
}

// ResolveCountryHotspot returns a deterministic on-land anchor coordinate for a
// country when exact city coordinates are unavailable.
func ResolveCountryHotspot(country string, slot uint8) (float64, float64, bool) {
	anchors, ok := countryHotspots[strings.ToUpper(strings.TrimSpace(country))]
	if !ok || len(anchors) == 0 {
		return 0, 0, false
	}
	chosen := anchors[int(slot)%len(anchors)]
	return chosen.lat, chosen.lon, true
}

// clusterRadiiDegrees matches progressive visual radii (~55km, ~111km, ~333km, ~1110km).
var clusterRadiiDegrees = []float64{0.5, 1.0, 3.0, 10.0}

// ClusterRealtimePoints merges nearby markers when a project has more distinct
// coordinates than target so the canvas remains crisp and fast.
func ClusterRealtimePoints(points []RealtimeGeoPoint, target int) []RealtimeGeoPoint {
	if len(points) == 0 {
		return []RealtimeGeoPoint{}
	}
	// First consolidate identical rounded coordinate + city keys.
	consolidated := consolidateGeoPoints(points)
	if target <= 0 || len(consolidated) <= target {
		return consolidated
	}
	for _, radius := range clusterRadiiDegrees {
		merged := mergePointsByRadius(consolidated, radius)
		if len(merged) <= target {
			return merged
		}
	}
	return consolidated[:target]
}

func consolidateGeoPoints(points []RealtimeGeoPoint) []RealtimeGeoPoint {
	byKey := make(map[string]*RealtimeGeoPoint, len(points))
	for _, point := range points {
		key := fmt.Sprintf("%s|%s|%.2f|%.2f|%t", point.Country, point.City, point.Latitude, point.Longitude, point.Approximate)
		if existing, ok := byKey[key]; ok {
			existing.Sessions += point.Sessions
			existing.RecentErrors += point.RecentErrors
			existing.Locations = mergeLocationRefs(existing.Locations, point.Locations)
			continue
		}
		copyPoint := point
		if len(copyPoint.Locations) == 0 {
			copyPoint.Locations = []RealtimeLocationRef{{
				Country:     point.Country,
				City:        point.City,
				Latitude:    point.Latitude,
				Longitude:   point.Longitude,
				Approximate: point.Approximate,
			}}
		}
		byKey[key] = &copyPoint
	}
	out := make([]RealtimeGeoPoint, 0, len(byKey))
	for _, point := range byKey {
		point.ID = buildGeoPointID(*point)
		out = append(out, *point)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Sessions != out[j].Sessions {
			return out[i].Sessions > out[j].Sessions
		}
		if out[i].RecentErrors != out[j].RecentErrors {
			return out[i].RecentErrors > out[j].RecentErrors
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func mergePointsByRadius(points []RealtimeGeoPoint, radius float64) []RealtimeGeoPoint {
	used := make([]bool, len(points))
	clusters := make([]RealtimeGeoPoint, 0, len(points))
	radiusSq := radius * radius
	for i := range points {
		if used[i] {
			continue
		}
		used[i] = true
		seed := points[i]
		totalSessions := seed.Sessions
		totalErrors := seed.RecentErrors
		weightedLat := seed.Latitude * float64(maxUint64(seed.Sessions, 1))
		weightedLon := seed.Longitude * float64(maxUint64(seed.Sessions, 1))
		totalWeight := float64(maxUint64(seed.Sessions, 1))
		locations := append([]RealtimeLocationRef(nil), seed.Locations...)
		approx := seed.Approximate
		country := seed.Country
		city := seed.City
		mergedCount := 1

		for j := i + 1; j < len(points); j++ {
			if used[j] {
				continue
			}
			dLat := points[j].Latitude - seed.Latitude
			dLon := points[j].Longitude - seed.Longitude
			if dLat*dLat+dLon*dLon > radiusSq {
				continue
			}
			used[j] = true
			mergedCount++
			w := float64(maxUint64(points[j].Sessions, 1))
			weightedLat += points[j].Latitude * w
			weightedLon += points[j].Longitude * w
			totalWeight += w
			totalSessions += points[j].Sessions
			totalErrors += points[j].RecentErrors
			locations = mergeLocationRefs(locations, points[j].Locations)
			if points[j].Country != country {
				country = seed.Country
			}
			approx = approx && points[j].Approximate
		}

		lat := math.Round((weightedLat/totalWeight)*100) / 100
		lon := math.Round((weightedLon/totalWeight)*100) / 100
		if mergedCount > 1 && city != "" {
			city = seed.City
		}
		cluster := RealtimeGeoPoint{
			Country:      country,
			City:         city,
			Latitude:     lat,
			Longitude:    lon,
			Sessions:     totalSessions,
			RecentErrors: totalErrors,
			Approximate:  approx,
			ClusterSize:  mergedCount,
			Locations:    locations,
		}
		cluster.ID = buildGeoPointID(cluster)
		clusters = append(clusters, cluster)
	}
	return clusters
}

func mergeLocationRefs(base, extra []RealtimeLocationRef) []RealtimeLocationRef {
	const maxLocations = 40
	seen := make(map[string]struct{}, len(base))
	out := make([]RealtimeLocationRef, 0, min(len(base)+len(extra), maxLocations))
	add := func(ref RealtimeLocationRef) {
		if len(out) >= maxLocations {
			return
		}
		key := fmt.Sprintf("%s|%s|%t", ref.Country, ref.City, ref.Approximate)
		if _, ok := seen[key]; ok {
			return
		}
		seen[key] = struct{}{}
		out = append(out, ref)
	}
	for _, ref := range base {
		add(ref)
	}
	for _, ref := range extra {
		add(ref)
	}
	return out
}

func buildGeoPointID(point RealtimeGeoPoint) string {
	return fmt.Sprintf("%s:%s:%.2f:%.2f", point.Country, point.City, point.Latitude, point.Longitude)
}

func maxUint64(a, b uint64) uint64 {
	if a > b {
		return a
	}
	return b
}
