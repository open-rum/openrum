package sourcemap

import (
	"container/list"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// appleStackFramePattern matches Apple backtrace lines:
// "0   ShopApp   0x0000000104a2b1c0 0x104a00000 + 176576"
// "1   ShopApp   0x0000000104a2c440 $s7ShopApp... + 44"
var appleStackFramePattern = regexp.MustCompile(`(?m)^\s*\d+\s+(\S+)\s+(0x[0-9a-fA-F]+)\s+(.+?)(?:\s+\+\s+(\d+))?\s*$`)

// DSYMSymbol represents one address range in an OpenRUM compact dSYM symbol table (`openrum-dsym-v1`).
type DSYMSymbol struct {
	Offset uint64 `json:"offset"`
	Size   uint64 `json:"size,omitempty"`
	Symbol string `json:"symbol"`
	File   string `json:"file,omitempty"`
	Line   int    `json:"line,omitempty"`
}

// DSYMSymbolTable is the parsed representation of an uploaded Apple symbol table JSON.
type DSYMSymbolTable struct {
	Format  string       `json:"format"`
	UUID    string       `json:"uuid,omitempty"`
	Image   string       `json:"image,omitempty"`
	Arch    string       `json:"arch,omitempty"`
	Symbols []DSYMSymbol `json:"symbols"`
}

// ParseDSYM validates and indexes an `openrum-dsym-v1` JSON symbol table.
func ParseDSYM(contents []byte) (*DSYMSymbolTable, error) {
	var table DSYMSymbolTable
	if err := json.Unmarshal(contents, &table); err != nil {
		return nil, &ResolveError{Code: FailureInvalidMap, Err: err}
	}
	if table.Format != "openrum-dsym-v1" || len(table.Symbols) == 0 {
		return nil, &ResolveError{Code: FailureInvalidMap, Err: errors.New("invalid openrum-dsym-v1 symbol table")}
	}
	sort.Slice(table.Symbols, func(i, j int) bool {
		return table.Symbols[i].Offset < table.Symbols[j].Offset
	})
	return &table, nil
}

// ResolveOffset resolves a relative offset within the binary image to its symbol and source location.
func (table *DSYMSymbolTable) ResolveOffset(offset uint64) (OriginalPosition, bool) {
	if table == nil || len(table.Symbols) == 0 {
		return OriginalPosition{}, false
	}
	idx := sort.Search(len(table.Symbols), func(i int) bool {
		return table.Symbols[i].Offset > offset
	}) - 1
	if idx < 0 {
		return OriginalPosition{}, false
	}
	sym := table.Symbols[idx]
	if sym.Size > 0 && offset >= sym.Offset+sym.Size {
		return OriginalPosition{}, false
	}
	source := sym.File
	if source == "" {
		source = table.Image
	}
	return OriginalPosition{
		Source:   source,
		Function: sym.Symbol,
		Line:     sym.Line,
		Column:   0,
	}, true
}

func isDSYMArtifact(artifact Artifact) bool {
	if artifact.ArtifactType == "dsym" {
		return true
	}
	lower := strings.ToLower(artifact.ArtifactName)
	return strings.HasSuffix(lower, ".dsym.json") || strings.HasSuffix(lower, ".openrum-dsym.json")
}

func parseAppleFrameOffset(symbolField, offsetStr string) (uint64, bool) {
	if offsetStr == "" {
		return 0, false
	}
	// Only resolve unsymbolicated hex-base frames (`0x104a00000 + 176576`) where
	// the trailing offset is the relative offset from the image load address.
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(symbolField)), "0x") {
		return 0, false
	}
	v, err := strconv.ParseUint(offsetStr, 10, 64)
	return v, err == nil
}

type dsymCacheEntry struct {
	key    string
	value  *DSYMSymbolTable
	weight int64
}

// DSYMCache is an LRU cache of parsed Apple dSYM symbol tables bounded by byte weight.
type DSYMCache struct {
	maxBytes int64
	mu       sync.Mutex
	used     int64
	entries  map[string]*list.Element
	order    *list.List
}

func NewDSYMCache(maxBytes int64) *DSYMCache {
	if maxBytes <= 0 {
		maxBytes = 128 << 20
	}
	return &DSYMCache{
		maxBytes: maxBytes,
		entries:  make(map[string]*list.Element),
		order:    list.New(),
	}
}

func (cache *DSYMCache) Get(key string) (*DSYMSymbolTable, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if el, ok := cache.entries[key]; ok {
		cache.order.MoveToFront(el)
		return el.Value.(*dsymCacheEntry).value, true
	}
	return nil, false
}

func (cache *DSYMCache) GetOrParse(key string, contents []byte) (*DSYMSymbolTable, error) {
	cache.mu.Lock()
	if el, ok := cache.entries[key]; ok {
		cache.order.MoveToFront(el)
		val := el.Value.(*dsymCacheEntry).value
		cache.mu.Unlock()
		return val, nil
	}
	cache.mu.Unlock()

	parsed, err := ParseDSYM(contents)
	if err != nil {
		return nil, err
	}
	weight := int64(len(contents))
	if weight <= 0 {
		weight = 1
	}

	cache.mu.Lock()
	defer cache.mu.Unlock()
	if el, ok := cache.entries[key]; ok {
		cache.order.MoveToFront(el)
		return el.Value.(*dsymCacheEntry).value, nil
	}
	if weight > cache.maxBytes {
		return parsed, nil
	}
	for cache.used+weight > cache.maxBytes {
		oldest := cache.order.Back()
		if oldest == nil {
			break
		}
		cache.order.Remove(oldest)
		entry := oldest.Value.(*dsymCacheEntry)
		delete(cache.entries, entry.key)
		cache.used -= entry.weight
	}
	entry := &dsymCacheEntry{key: key, value: parsed, weight: weight}
	cache.entries[key] = cache.order.PushFront(entry)
	cache.used += weight
	return parsed, nil
}
