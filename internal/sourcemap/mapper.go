package sourcemap

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

const (
	MaxStackBytes  = 256 << 10
	MaxStackFrames = 50
)

var (
	stackFramePattern         = regexp.MustCompile(`^\s*(?:at\s+)?([^\n(@]*?)(?:\s*\(|\s*@)?((?:(?:https?|file|webpack|app|weapp)://|/)[^\s)]+):(\d+):(\d+)\)?\s*$`)
	hermesStackFramePattern   = regexp.MustCompile(`^\s*(?:at\s+)?(?:([^\n(]*?)\s*\(\s*)?address at\s+([^\s):]+):(\d+):(\d+)\)?\s*$`)
	rnBundleStackFramePattern = regexp.MustCompile(`^\s*(?:at\s+)?(?:([^\n(@:]*?)(?:\s*\(|\s*@))?([A-Za-z0-9._/-]+\.(?:bundle|jsbundle|hbc|js|mjs|cjs)(?:\?[^\s):]*)?):(\d+):(\d+)\)?\s*$`)
)

func parseJSStackFrames(raw string, maxFrames int) []StackFrame {
	frames := make([]StackFrame, 0, min(maxFrames, 16))
	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		var match []string
		switch {
		case stackFramePattern.MatchString(trimmed):
			match = stackFramePattern.FindStringSubmatch(trimmed)
		case hermesStackFramePattern.MatchString(trimmed):
			match = hermesStackFramePattern.FindStringSubmatch(trimmed)
		case rnBundleStackFramePattern.MatchString(trimmed):
			match = rnBundleStackFramePattern.FindStringSubmatch(trimmed)
		default:
			continue
		}
		lineNum, _ := strconv.Atoi(match[3])
		colNum, _ := strconv.Atoi(match[4])
		frames = append(frames, StackFrame{
			Function: strings.TrimSpace(match[1]),
			URL:      match[2],
			Line:     lineNum,
			Column:   colNum,
		})
		if len(frames) == maxFrames {
			break
		}
	}
	return frames
}

type StackFrame struct {
	Function string            `json:"function,omitempty"`
	URL      string            `json:"url"`
	Line     int               `json:"line"`
	Column   int               `json:"column"`
	Original *OriginalPosition `json:"original,omitempty"`
	Failure  FailureCode       `json:"failure,omitempty"`
}

type MappedStack struct {
	Raw     string       `json:"raw"`
	Status  string       `json:"status"`
	Failure FailureCode  `json:"failure,omitempty"`
	Frames  []StackFrame `json:"frames"`
}

// ErrRetryable marks a stack that could not be mapped because a dependency
// (object storage or the artifact catalog) failed. Such results are never
// persisted, so the event is mapped again once the dependency recovers.
var ErrRetryable = errors.New("source map mapping is temporarily unavailable")

func retryable(err error) error {
	return fmt.Errorf("%w: %w", ErrRetryable, err)
}

type Mapper struct {
	artifacts     ArtifactLister
	storage       Storage
	cache         *Cache
	proguardCache *ProGuardCache
	dsymCache     *DSYMCache
}

func NewMapper(artifacts ArtifactLister, storage Storage, cache *Cache) *Mapper {
	if cache == nil {
		cache = NewCache(128 << 20)
	}
	return &Mapper{
		artifacts:     artifacts,
		storage:       storage,
		cache:         cache,
		proguardCache: NewProGuardCache(128 << 20),
		dsymCache:     NewDSYMCache(128 << 20),
	}
}

// MapStack resolves every recognised frame. Content problems become per-frame
// failure codes in the returned stack; an error wrapping ErrRetryable means the
// result is incomplete for transient reasons and must not be saved.
func (mapper *Mapper) MapStack(ctx context.Context, projectID uuid.UUID, release, dist, raw string) (MappedStack, error) {
	result := MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}
	if release == "" {
		result.Failure = FailureMissingRelease
		return result, nil
	}
	if len(raw) == 0 || len(raw) > MaxStackBytes {
		result.Failure = FailureResourceLimit
		return result, nil
	}
	parsedFrames := parseJSStackFrames(raw, MaxStackFrames+1)
	if len(parsedFrames) == 0 {
		jvmMatches := jvmStackFramePattern.FindAllStringSubmatch(raw, MaxStackFrames+1)
		if len(jvmMatches) > 0 {
			return mapper.mapJVMStack(ctx, projectID, release, dist, raw, jvmMatches)
		}
		appleMatches := appleStackFramePattern.FindAllStringSubmatch(raw, MaxStackFrames+1)
		if len(appleMatches) > 0 {
			return mapper.mapAppleStack(ctx, projectID, release, dist, raw, appleMatches)
		}
		result.Failure = FailureNoMapping
		return result, nil
	}
	if len(parsedFrames) > MaxStackFrames {
		parsedFrames = parsedFrames[:MaxStackFrames]
		result.Failure = FailureResourceLimit
	}
	ready, err := mapper.artifacts.ReadyArtifacts(ctx, projectID, release, dist)
	if err != nil {
		return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, retryable(err)
	}
	artifacts := make(map[string]Artifact, len(ready))
	candidates := make([]ArtifactCandidate, 0, len(ready))
	for _, artifact := range ready {
		key := artifact.ID.String()
		artifacts[key] = artifact
		candidates = append(candidates, ArtifactCandidate{ID: key, Release: artifact.Release, Dist: artifact.Dist, ArtifactName: artifact.ArtifactName})
	}
	// Frames of one stack usually share a bundle; remember per-artifact
	// outcomes, including failures the shared cache does not keep.
	loaded := make(map[string]loadedMap)
	mappedCount := 0
	for _, frame := range parsedFrames {
		candidate, err := MatchArtifact(candidates, release, dist, frame.URL)
		var parsed *ParsedMap
		if err == nil {
			parsed, err = mapper.load(ctx, artifacts[candidate.ID], frame.URL, loaded)
			if errors.Is(err, ErrRetryable) {
				return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, err
			}
		}
		var position OriginalPosition
		if err == nil {
			position, err = parsed.Resolve(frame.Line, frame.Column)
		}
		if err != nil {
			frame.Failure = failureOr(err, FailureInvalidMap)
			if result.Failure == "" {
				result.Failure = frame.Failure
			}
		} else {
			frame.Original = &position
			mappedCount++
		}
		result.Frames = append(result.Frames, frame)
	}
	switch {
	case mappedCount == len(result.Frames):
		result.Status, result.Failure = "mapped", ""
	case mappedCount > 0:
		result.Status = "partial"
	default:
		result.Status = "failed"
	}
	return result, nil
}

type loadedMap struct {
	parsed *ParsedMap
	err    error
}

// load returns the parsed map for artifact, consulting the shared cache by
// content digest before touching object storage.
func (mapper *Mapper) load(ctx context.Context, artifact Artifact, generatedURL string, loaded map[string]loadedMap) (*ParsedMap, error) {
	key := ArtifactCacheKey(artifact)
	if previous, ok := loaded[key]; ok {
		return previous.parsed, previous.err
	}
	if parsed, ok := mapper.cache.Get(key); ok {
		loaded[key] = loadedMap{parsed: parsed}
		return parsed, nil
	}
	if mapper.storage == nil {
		return nil, retryable(ErrInvalidStorage)
	}
	contents, err := mapper.storage.Read(ctx, artifact.OSSKey, MaxMapBytes)
	if err != nil {
		switch {
		case FailureOf(err) != "":
		case IsObjectNotFound(err):
			// The catalog says ready but the object is gone; retrying would
			// never succeed, so record it like any other missing artifact.
			err = &ResolveError{Code: FailureMissingArtifact, Err: err}
		default:
			return nil, retryable(err)
		}
		loaded[key] = loadedMap{err: err}
		return nil, err
	}
	var parsed *ParsedMap
	if err = ValidateArtifactBytes(artifact, contents); err == nil {
		parsed, err = mapper.cache.GetOrParse(key, generatedURL+".map", contents)
	}
	loaded[key] = loadedMap{parsed: parsed, err: err}
	return parsed, err
}

func failureOr(err error, fallback FailureCode) FailureCode {
	if failure := FailureOf(err); failure != "" {
		return failure
	}
	return fallback
}

func (mapper *Mapper) mapJVMStack(ctx context.Context, projectID uuid.UUID, release, dist, raw string, matches [][]string) (MappedStack, error) {
	result := MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}
	if len(matches) > MaxStackFrames {
		matches = matches[:MaxStackFrames]
		result.Failure = FailureResourceLimit
	}
	ready, err := mapper.artifacts.ReadyArtifacts(ctx, projectID, release, dist)
	if err != nil {
		return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, retryable(err)
	}
	var proguardArtifacts []Artifact
	for _, artifact := range ready {
		if isProGuardArtifact(artifact) {
			proguardArtifacts = append(proguardArtifacts, artifact)
		}
	}
	if len(proguardArtifacts) == 0 {
		result.Failure = FailureMissingArtifact
		for _, match := range matches {
			line, _ := strconv.Atoi(match[4])
			result.Frames = append(result.Frames, StackFrame{
				Function: match[1] + "." + match[2],
				URL:      match[3],
				Line:     line,
				Failure:  FailureMissingArtifact,
			})
		}
		return result, nil
	}
	mapping, loadErr := mapper.loadProGuard(ctx, proguardArtifacts[0])
	if errors.Is(loadErr, ErrRetryable) {
		return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, loadErr
	}
	mappedCount := 0
	for _, match := range matches {
		obfClass, obfMethod, sourceFile := match[1], match[2], match[3]
		line, _ := strconv.Atoi(match[4])
		frame := StackFrame{
			Function: obfClass + "." + obfMethod,
			URL:      sourceFile,
			Line:     line,
		}
		if loadErr != nil {
			frame.Failure = failureOr(loadErr, FailureInvalidMap)
			if result.Failure == "" {
				result.Failure = frame.Failure
			}
		} else if position, ok := mapping.ResolveFrame(obfClass, obfMethod, sourceFile, line); ok {
			frame.Original = &position
			mappedCount++
		} else {
			frame.Failure = FailureNoMapping
		}
		result.Frames = append(result.Frames, frame)
	}
	switch {
	case mappedCount == len(result.Frames):
		result.Status, result.Failure = "mapped", ""
	case mappedCount > 0:
		result.Status = "partial"
	default:
		result.Status = "failed"
		if result.Failure == "" {
			result.Failure = FailureNoMapping
		}
	}
	return result, nil
}

func (mapper *Mapper) loadProGuard(ctx context.Context, artifact Artifact) (*ProGuardMap, error) {
	if mapper.proguardCache == nil {
		mapper.proguardCache = NewProGuardCache(128 << 20)
	}
	key := ArtifactCacheKey(artifact)
	if parsed, ok := mapper.proguardCache.Get(key); ok {
		return parsed, nil
	}
	if mapper.storage == nil {
		return nil, retryable(ErrInvalidStorage)
	}
	contents, err := mapper.storage.Read(ctx, artifact.OSSKey, MaxMapBytes)
	if err != nil {
		switch {
		case FailureOf(err) != "":
			return nil, err
		case IsObjectNotFound(err):
			return nil, &ResolveError{Code: FailureMissingArtifact, Err: err}
		default:
			return nil, retryable(err)
		}
	}
	if err := ValidateArtifactBytes(artifact, contents); err != nil {
		return nil, err
	}
	return mapper.proguardCache.GetOrParse(key, contents)
}

func (mapper *Mapper) mapAppleStack(ctx context.Context, projectID uuid.UUID, release, dist, raw string, matches [][]string) (MappedStack, error) {
	result := MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}
	if len(matches) > MaxStackFrames {
		matches = matches[:MaxStackFrames]
		result.Failure = FailureResourceLimit
	}
	ready, err := mapper.artifacts.ReadyArtifacts(ctx, projectID, release, dist)
	if err != nil {
		return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, retryable(err)
	}
	var dsymArtifacts []Artifact
	for _, artifact := range ready {
		if isDSYMArtifact(artifact) {
			dsymArtifacts = append(dsymArtifacts, artifact)
		}
	}
	if len(dsymArtifacts) == 0 {
		result.Failure = FailureMissingArtifact
		for _, match := range matches {
			result.Frames = append(result.Frames, StackFrame{
				Function: strings.TrimSpace(match[3]),
				URL:      match[1],
				Failure:  FailureMissingArtifact,
			})
		}
		return result, nil
	}
	table, loadErr := mapper.loadDSYM(ctx, dsymArtifacts[0])
	if errors.Is(loadErr, ErrRetryable) {
		return MappedStack{Raw: raw, Status: "failed", Frames: []StackFrame{}}, loadErr
	}
	mappedCount := 0
	for _, match := range matches {
		image, symField, offsetStr := match[1], strings.TrimSpace(match[3]), match[4]
		frame := StackFrame{
			Function: symField,
			URL:      image,
		}
		if loadErr != nil {
			frame.Failure = failureOr(loadErr, FailureInvalidMap)
			if result.Failure == "" {
				result.Failure = frame.Failure
			}
		} else if offset, ok := parseAppleFrameOffset(symField, offsetStr); ok &&
			(table.Image == "" || strings.EqualFold(table.Image, image)) {
			if position, resolved := table.ResolveOffset(offset); resolved {
				frame.Original = &position
				mappedCount++
			} else {
				frame.Failure = FailureNoMapping
			}
		} else {
			frame.Failure = FailureNoMapping
		}
		result.Frames = append(result.Frames, frame)
	}
	switch {
	case mappedCount == len(result.Frames):
		result.Status, result.Failure = "mapped", ""
	case mappedCount > 0:
		result.Status = "partial"
	default:
		result.Status = "failed"
		if result.Failure == "" {
			result.Failure = FailureNoMapping
		}
	}
	return result, nil
}

func (mapper *Mapper) loadDSYM(ctx context.Context, artifact Artifact) (*DSYMSymbolTable, error) {
	if mapper.dsymCache == nil {
		mapper.dsymCache = NewDSYMCache(128 << 20)
	}
	key := ArtifactCacheKey(artifact)
	if parsed, ok := mapper.dsymCache.Get(key); ok {
		return parsed, nil
	}
	if mapper.storage == nil {
		return nil, retryable(ErrInvalidStorage)
	}
	contents, err := mapper.storage.Read(ctx, artifact.OSSKey, MaxMapBytes)
	if err != nil {
		switch {
		case FailureOf(err) != "":
			return nil, err
		case IsObjectNotFound(err):
			return nil, &ResolveError{Code: FailureMissingArtifact, Err: err}
		default:
			return nil, retryable(err)
		}
	}
	if err := ValidateArtifactBytes(artifact, contents); err != nil {
		return nil, err
	}
	return mapper.dsymCache.GetOrParse(key, contents)
}
