package sourcemap

import (
	"bufio"
	"bytes"
	"container/list"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

var (
	jvmStackFramePattern = regexp.MustCompile(`(?m)^\s*at\s+([A-Za-z0-9_$.<>/-]+)\.([A-Za-z0-9_$<>-]+)\(([^():]+)(?::(\d+))?\)\s*$`)
	pgMethodPattern      = regexp.MustCompile(`^(?:(\d+):(\d+):)?\S+\s+([A-Za-z0-9_$.<>/-]+)\([^)]*\)(?::(\d+)(?::(\d+))?)?\s*->\s*([A-Za-z0-9_$<>-]+)$`)
)

// ProGuardMap holds an indexed ProGuard / R8 mapping.txt file keyed by
// obfuscated class name.
type ProGuardMap struct {
	classes map[string]*proguardClass
}

type proguardClass struct {
	original   string
	sourceFile string
	methods    map[string][]proguardMethod
}

type proguardMethod struct {
	originalClass  string
	originalMethod string
	obfStart       int
	obfEnd         int
	origStart      int
	origEnd        int
}

type r8MappingComment struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
}

// ParseProGuardMap parses a ProGuard or R8 mapping.txt payload into an
// in-memory lookup index.
func ParseProGuardMap(contents []byte) (*ProGuardMap, error) {
	if len(contents) == 0 {
		return nil, &ResolveError{Code: FailureInvalidMap, Err: errors.New("empty ProGuard mapping")}
	}
	if int64(len(contents)) > MaxMapBytes {
		return nil, &ResolveError{Code: FailureResourceLimit, Err: errors.New("ProGuard mapping exceeds size limit")}
	}
	classes := make(map[string]*proguardClass)
	var current *proguardClass

	scanner := bufio.NewScanner(bytes.NewReader(contents))
	scanner.Buffer(make([]byte, 0, 64<<10), 2<<20)
	for scanner.Scan() {
		rawLine := scanner.Text()
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "#") {
			if current != nil {
				commentBody := strings.TrimSpace(strings.TrimPrefix(trimmed, "#"))
				if strings.HasPrefix(commentBody, "{") {
					var meta r8MappingComment
					if json.Unmarshal([]byte(commentBody), &meta) == nil && meta.ID == "sourceFile" && meta.FileName != "" {
						current.sourceFile = meta.FileName
					}
				}
			}
			continue
		}
		// Class mapping line has no leading whitespace and ends with ':'.
		if rawLine[0] != ' ' && rawLine[0] != '\t' && strings.HasSuffix(trimmed, ":") {
			header := strings.TrimSuffix(trimmed, ":")
			parts := strings.Split(header, " -> ")
			if len(parts) != 2 {
				current = nil
				continue
			}
			orig := strings.TrimSpace(parts[0])
			obf := strings.TrimSpace(parts[1])
			if orig == "" || obf == "" {
				current = nil
				continue
			}
			current = &proguardClass{original: orig, methods: make(map[string][]proguardMethod)}
			classes[obf] = current
			continue
		}
		if current == nil || !strings.Contains(trimmed, "(") {
			continue
		}
		match := pgMethodPattern.FindStringSubmatch(trimmed)
		if len(match) == 0 {
			continue
		}
		obfStart, _ := strconv.Atoi(match[1])
		obfEnd, _ := strconv.Atoi(match[2])
		origFull := match[3]
		origStart, _ := strconv.Atoi(match[4])
		origEnd, _ := strconv.Atoi(match[5])
		if origStart > 0 && origEnd == 0 {
			origEnd = origStart
		}
		obfMethod := match[6]

		origClass := current.original
		origMethod := origFull
		if dot := strings.LastIndexByte(origFull, '.'); dot >= 0 {
			origClass = origFull[:dot]
			origMethod = origFull[dot+1:]
		}
		current.methods[obfMethod] = append(current.methods[obfMethod], proguardMethod{
			originalClass:  origClass,
			originalMethod: origMethod,
			obfStart:       obfStart,
			obfEnd:         obfEnd,
			origStart:      origStart,
			origEnd:        origEnd,
		})
	}
	if err := scanner.Err(); err != nil {
		return nil, &ResolveError{Code: FailureInvalidMap, Err: err}
	}
	if len(classes) == 0 {
		return nil, &ResolveError{Code: FailureInvalidMap, Err: errors.New("no class mappings found in ProGuard file")}
	}
	return &ProGuardMap{classes: classes}, nil
}

// ResolveFrame maps one obfuscated JVM class, method, and line back to its
// authored symbol and source location.
func (mapping *ProGuardMap) ResolveFrame(obfClass, obfMethod, fallbackSource string, line int) (OriginalPosition, bool) {
	if mapping == nil {
		return OriginalPosition{}, false
	}
	cls, ok := mapping.classes[obfClass]
	if !ok {
		return OriginalPosition{}, false
	}
	candidates := cls.methods[obfMethod]
	var chosen *proguardMethod
	// Prefer a matching obfuscated line range; R8 emits inline frames in order
	// with the innermost frame first, so keep the first matching range.
	if line > 0 {
		for index := range candidates {
			entry := &candidates[index]
			if entry.obfStart > 0 && line >= entry.obfStart && line <= entry.obfEnd {
				chosen = entry
				break
			}
		}
	}
	if chosen == nil && len(candidates) > 0 {
		for index := range candidates {
			if candidates[index].obfStart == 0 {
				chosen = &candidates[index]
				break
			}
		}
		if chosen == nil {
			chosen = &candidates[0]
		}
	}
	origClass := cls.original
	origMethod := obfMethod
	resolvedLine := line
	if chosen != nil {
		origClass = chosen.originalClass
		origMethod = chosen.originalMethod
		if chosen.origStart > 0 {
			if chosen.obfStart > 0 && chosen.origEnd > chosen.origStart && line >= chosen.obfStart {
				offset := line - chosen.obfStart
				resolvedLine = chosen.origStart + offset
				if resolvedLine > chosen.origEnd {
					resolvedLine = chosen.origEnd
				}
			} else {
				resolvedLine = chosen.origStart
			}
		}
	}
	source := proguardSourcePath(origClass, cls.sourceFile, fallbackSource)
	return OriginalPosition{
		Source:   source,
		Function: origClass + "." + origMethod,
		Line:     resolvedLine,
		Column:   0,
	}, true
}

func proguardSourcePath(origClass, r8SourceFile, fallbackSource string) string {
	pkgPath := ""
	simpleClass := origClass
	if dot := strings.LastIndexByte(origClass, '.'); dot >= 0 {
		pkgPath = strings.ReplaceAll(origClass[:dot], ".", "/") + "/"
		simpleClass = origClass[dot+1:]
	}
	if dollar := strings.IndexByte(simpleClass, '$'); dollar >= 0 {
		simpleClass = simpleClass[:dollar]
	}
	if r8SourceFile != "" {
		return pkgPath + r8SourceFile
	}
	if fallbackSource != "" && fallbackSource != "Unknown Source" && fallbackSource != "SourceFile" && fallbackSource != "Native Method" {
		return pkgPath + fallbackSource
	}
	return pkgPath + simpleClass + ".java"
}

func isProGuardArtifact(artifact Artifact) bool {
	if artifact.ArtifactType == "proguard" {
		return true
	}
	lower := strings.ToLower(artifact.ArtifactName)
	return lower == "mapping.txt" || strings.HasSuffix(lower, "/mapping.txt") || strings.HasSuffix(lower, ".mapping")
}

type proguardCacheEntry struct {
	key    string
	value  *ProGuardMap
	weight int64
}

// ProGuardCache caches parsed ProGuard mapping indexes keyed by content digest.
type ProGuardCache struct {
	mutex   sync.Mutex
	maximum int64
	used    int64
	entries map[string]*list.Element
	order   *list.List
}

func NewProGuardCache(maximumBytes int64) *ProGuardCache {
	if maximumBytes <= 0 {
		maximumBytes = MaxMapBytes
	}
	return &ProGuardCache{maximum: maximumBytes, entries: make(map[string]*list.Element), order: list.New()}
}

func (cache *ProGuardCache) Get(key string) (*ProGuardMap, bool) {
	cache.mutex.Lock()
	defer cache.mutex.Unlock()
	element := cache.entries[key]
	if element == nil {
		return nil, false
	}
	cache.order.MoveToFront(element)
	return element.Value.(*proguardCacheEntry).value, true
}

func (cache *ProGuardCache) GetOrParse(key string, contents []byte) (*ProGuardMap, error) {
	cache.mutex.Lock()
	defer cache.mutex.Unlock()
	if element := cache.entries[key]; element != nil {
		cache.order.MoveToFront(element)
		return element.Value.(*proguardCacheEntry).value, nil
	}
	parsed, err := ParseProGuardMap(contents)
	if err != nil {
		return nil, err
	}
	weight := int64(len(contents))
	if weight > cache.maximum {
		return nil, &ResolveError{Code: FailureResourceLimit}
	}
	for cache.used+weight > cache.maximum && cache.order.Len() > 0 {
		oldest := cache.order.Back()
		entry := oldest.Value.(*proguardCacheEntry)
		delete(cache.entries, entry.key)
		cache.used -= entry.weight
		cache.order.Remove(oldest)
	}
	entry := &proguardCacheEntry{key: key, value: parsed, weight: weight}
	cache.entries[key] = cache.order.PushFront(entry)
	cache.used += weight
	return parsed, nil
}
