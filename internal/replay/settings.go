// Package replay defines project configuration, wire contracts, object key
// conventions, and storage boundaries for OpenRUM Session Replay.
package replay

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

type PrivacyMode string

const (
	PrivacyModeBalanced PrivacyMode = "balanced"
	PrivacyModeStrict   PrivacyMode = "strict"
)

type TriggerKind string

const (
	TriggerKindError  TriggerKind = "error"
	TriggerKindManual TriggerKind = "manual"
)

const (
	DefaultErrorSampleRate           = 1.0
	DefaultPreErrorBufferSeconds     = 60
	DefaultPostErrorCaptureSeconds   = 30
	DefaultMaxSessionDurationSeconds = 300
	DefaultRetentionDays             = 14

	MinPreErrorBufferSeconds     = 15
	MaxPreErrorBufferSeconds     = 120
	MinPostErrorCaptureSeconds   = 0
	MaxPostErrorCaptureSeconds   = 120
	MinMaxSessionDurationSeconds = 60
	MaxMaxSessionDurationSeconds = 1800

	MaxSelectorsPerList = 64
	MaxSelectorLength   = 256

	MaxCompressedSegmentBytes    = 2 << 20  // 2 MiB compressed per segment
	MaxRawSegmentBytes           = 8 << 20  // 8 MiB uncompressed per segment
	MaxSegmentsPerSession        = 60       // hard cap per session
	MaxCompressedBytesPerSession = 20 << 20 // 20 MiB compressed per session

	SegmentContentType = "application/json"
	ObjectPrefix       = "replays/"
)

var ErrInvalidSettings = errors.New("invalid session replay settings")

// Settings is the project-scoped Session Replay configuration stored in
// projects.replay_settings.
type Settings struct {
	Enabled                   bool        `json:"enabled"`
	ErrorSampleRate           *float64    `json:"errorSampleRate,omitempty"`
	PrivacyMode               PrivacyMode `json:"privacyMode,omitempty"`
	MaskSelectors             []string    `json:"maskSelectors,omitempty"`
	UnmaskSelectors           []string    `json:"unmaskSelectors,omitempty"`
	BlockSelectors            []string    `json:"blockSelectors,omitempty"`
	BlockMedia                bool        `json:"blockMedia"`
	PreErrorBufferSeconds     int         `json:"preErrorBufferSeconds,omitempty"`
	PostErrorCaptureSeconds   int         `json:"postErrorCaptureSeconds,omitempty"`
	MaxSessionDurationSeconds int         `json:"maxSessionDurationSeconds,omitempty"`
}

// ClientConfig is the browser-facing projection embedded in /api/v1/sdk/config.
type ClientConfig struct {
	Enabled                   bool        `json:"enabled"`
	Available                 bool        `json:"available"`
	ErrorSampleRate           float64     `json:"errorSampleRate"`
	PrivacyMode               PrivacyMode `json:"privacyMode"`
	MaskSelectors             []string    `json:"maskSelectors"`
	UnmaskSelectors           []string    `json:"unmaskSelectors"`
	BlockSelectors            []string    `json:"blockSelectors"`
	BlockMedia                bool        `json:"blockMedia"`
	PreErrorBufferSeconds     int         `json:"preErrorBufferSeconds"`
	PostErrorCaptureSeconds   int         `json:"postErrorCaptureSeconds"`
	MaxSessionDurationSeconds int         `json:"maxSessionDurationSeconds"`
}

func DefaultSettings() Settings {
	rate := DefaultErrorSampleRate
	return Settings{
		Enabled:                   false,
		ErrorSampleRate:           &rate,
		PrivacyMode:               PrivacyModeBalanced,
		MaskSelectors:             []string{},
		UnmaskSelectors:           []string{},
		BlockSelectors:            []string{},
		BlockMedia:                false,
		PreErrorBufferSeconds:     DefaultPreErrorBufferSeconds,
		PostErrorCaptureSeconds:   DefaultPostErrorCaptureSeconds,
		MaxSessionDurationSeconds: DefaultMaxSessionDurationSeconds,
	}
}

func (settings Settings) EffectiveErrorSampleRate() float64 {
	if settings.ErrorSampleRate == nil {
		return DefaultErrorSampleRate
	}
	return *settings.ErrorSampleRate
}

// Normalize fills unset defaults, trims selector whitespace, and deduplicates
// selector lists while preserving explicit zero rates and explicit durations.
func (settings Settings) Normalize() Settings {
	normalized := settings
	if normalized.ErrorSampleRate == nil {
		rate := DefaultErrorSampleRate
		normalized.ErrorSampleRate = &rate
	} else {
		rate := *normalized.ErrorSampleRate
		normalized.ErrorSampleRate = &rate
	}
	mode := PrivacyMode(strings.ToLower(strings.TrimSpace(string(normalized.PrivacyMode))))
	if mode == "" {
		mode = PrivacyModeBalanced
	}
	normalized.PrivacyMode = mode
	normalized.MaskSelectors = normalizeSelectors(normalized.MaskSelectors)
	normalized.UnmaskSelectors = normalizeSelectors(normalized.UnmaskSelectors)
	normalized.BlockSelectors = normalizeSelectors(normalized.BlockSelectors)
	if normalized.PreErrorBufferSeconds == 0 {
		normalized.PreErrorBufferSeconds = DefaultPreErrorBufferSeconds
	}
	if normalized.PostErrorCaptureSeconds == 0 && settings.PostErrorCaptureSeconds == 0 && !settings.Enabled && settings.PrivacyMode == "" && settings.ErrorSampleRate == nil {
		normalized.PostErrorCaptureSeconds = DefaultPostErrorCaptureSeconds
	}
	if normalized.MaxSessionDurationSeconds == 0 {
		normalized.MaxSessionDurationSeconds = DefaultMaxSessionDurationSeconds
	}
	return normalized
}

// NormalizeStored fills defaults for a settings document read from Postgres
// (including an empty {} document from projects created before replay existed).
func NormalizeStored(settings Settings) Settings {
	if settings.ErrorSampleRate == nil && settings.PrivacyMode == "" &&
		settings.PreErrorBufferSeconds == 0 && settings.PostErrorCaptureSeconds == 0 &&
		settings.MaxSessionDurationSeconds == 0 && !settings.Enabled &&
		len(settings.MaskSelectors) == 0 && len(settings.UnmaskSelectors) == 0 && len(settings.BlockSelectors) == 0 &&
		!settings.BlockMedia {
		return DefaultSettings()
	}
	return settings.Normalize()
}

func (settings Settings) Validate() error {
	if settings.ErrorSampleRate != nil {
		rate := *settings.ErrorSampleRate
		if math.IsNaN(rate) || math.IsInf(rate, 0) || rate < 0 || rate > 1 {
			return fmt.Errorf("%w: errorSampleRate must be between 0 and 1", ErrInvalidSettings)
		}
	}
	switch settings.PrivacyMode {
	case "", PrivacyModeBalanced, PrivacyModeStrict:
	default:
		return fmt.Errorf("%w: unsupported privacyMode %q", ErrInvalidSettings, settings.PrivacyMode)
	}
	if err := validateSelectors("maskSelectors", settings.MaskSelectors); err != nil {
		return err
	}
	if err := validateSelectors("unmaskSelectors", settings.UnmaskSelectors); err != nil {
		return err
	}
	if err := validateSelectors("blockSelectors", settings.BlockSelectors); err != nil {
		return err
	}
	if settings.PreErrorBufferSeconds < MinPreErrorBufferSeconds || settings.PreErrorBufferSeconds > MaxPreErrorBufferSeconds {
		return fmt.Errorf("%w: preErrorBufferSeconds must be between %d and %d",
			ErrInvalidSettings, MinPreErrorBufferSeconds, MaxPreErrorBufferSeconds)
	}
	if settings.PostErrorCaptureSeconds < MinPostErrorCaptureSeconds || settings.PostErrorCaptureSeconds > MaxPostErrorCaptureSeconds {
		return fmt.Errorf("%w: postErrorCaptureSeconds must be between %d and %d",
			ErrInvalidSettings, MinPostErrorCaptureSeconds, MaxPostErrorCaptureSeconds)
	}
	if settings.MaxSessionDurationSeconds < MinMaxSessionDurationSeconds || settings.MaxSessionDurationSeconds > MaxMaxSessionDurationSeconds {
		return fmt.Errorf("%w: maxSessionDurationSeconds must be between %d and %d",
			ErrInvalidSettings, MinMaxSessionDurationSeconds, MaxMaxSessionDurationSeconds)
	}
	return nil
}

// ClientProjection builds the browser SDK replay configuration. When object
// storage is unavailable or the instance is in hard-stop, Available and Enabled
// are both forced to false so browsers keep zero recording overhead.
func (settings Settings) ClientProjection(storageReady bool, emergencySampleRate *float64) ClientConfig {
	normalized := NormalizeStored(settings)
	rate := normalized.EffectiveErrorSampleRate()
	if emergencySampleRate != nil && *emergencySampleRate >= 0 && *emergencySampleRate < rate {
		rate = *emergencySampleRate
	}
	enabled := normalized.Enabled && storageReady && rate > 0
	return ClientConfig{
		Enabled:                   enabled,
		Available:                 storageReady,
		ErrorSampleRate:           rate,
		PrivacyMode:               normalized.PrivacyMode,
		MaskSelectors:             nonNilSlice(normalized.MaskSelectors),
		UnmaskSelectors:           nonNilSlice(normalized.UnmaskSelectors),
		BlockSelectors:            nonNilSlice(normalized.BlockSelectors),
		BlockMedia:                normalized.BlockMedia || normalized.PrivacyMode == PrivacyModeStrict,
		PreErrorBufferSeconds:     normalized.PreErrorBufferSeconds,
		PostErrorCaptureSeconds:   normalized.PostErrorCaptureSeconds,
		MaxSessionDurationSeconds: normalized.MaxSessionDurationSeconds,
	}
}

func ValidTriggerKind(raw string) (TriggerKind, bool) {
	switch TriggerKind(strings.ToLower(strings.TrimSpace(raw))) {
	case "", TriggerKindError:
		return TriggerKindError, true
	case TriggerKindManual:
		return TriggerKindManual, true
	default:
		return "", false
	}
}

// ObjectKey returns the isolated object storage key for one compressed replay
// segment under the replays/ prefix.
func ObjectKey(projectID, sessionID uuid.UUID, startedAt time.Time, seq int) string {
	day := startedAt.UTC().Format("2006-01-02")
	return fmt.Sprintf("%s%s/%s/%s/%06d.json.gz", ObjectPrefix, projectID.String(), day, sessionID.String(), seq)
}

func normalizeSelectors(raw []string) []string {
	if len(raw) == 0 {
		return []string{}
	}
	seen := make(map[string]struct{}, len(raw))
	result := make([]string, 0, len(raw))
	for _, entry := range raw {
		trimmed := strings.TrimSpace(entry)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func validateSelectors(field string, selectors []string) error {
	if len(selectors) > MaxSelectorsPerList {
		return fmt.Errorf("%w: %s exceeds maximum of %d selectors", ErrInvalidSettings, field, MaxSelectorsPerList)
	}
	for _, selector := range selectors {
		if len(selector) == 0 || len(selector) > MaxSelectorLength {
			return fmt.Errorf("%w: %s entry length must be between 1 and %d", ErrInvalidSettings, field, MaxSelectorLength)
		}
		for _, r := range selector {
			if unicode.IsControl(r) {
				return fmt.Errorf("%w: %s entry contains control characters", ErrInvalidSettings, field)
			}
		}
		if !isPlausibleCSSSelector(selector) {
			return fmt.Errorf("%w: %s contains invalid CSS selector %q", ErrInvalidSettings, field, selector)
		}
	}
	return nil
}

// isPlausibleCSSSelector rejects malformed selectors (unbalanced brackets or
// quotes, empty comma segments, dangling combinators) before they reach browsers.
func isPlausibleCSSSelector(selector string) bool {
	trimmed := strings.TrimSpace(selector)
	if trimmed == "" {
		return false
	}
	var stack []byte
	var quote byte
	escaped := false
	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' {
			escaped = true
			continue
		}
		if quote != 0 {
			if ch == quote {
				quote = 0
			}
			continue
		}
		switch ch {
		case '"', '\'':
			quote = ch
		case '[', '(':
			stack = append(stack, ch)
		case ']':
			if len(stack) == 0 || stack[len(stack)-1] != '[' {
				return false
			}
			stack = stack[:len(stack)-1]
		case ')':
			if len(stack) == 0 || stack[len(stack)-1] != '(' {
				return false
			}
			stack = stack[:len(stack)-1]
		}
	}
	if escaped || quote != 0 || len(stack) != 0 {
		return false
	}
	first := trimmed[0]
	last := trimmed[len(trimmed)-1]
	if first == ',' || last == ',' || last == '>' || last == '+' || last == '~' ||
		first == '>' || first == '+' || first == '~' {
		return false
	}
	for _, part := range strings.Split(trimmed, ",") {
		if strings.TrimSpace(part) == "" {
			return false
		}
	}
	return true
}

func nonNilSlice(values []string) []string {
	if values == nil {
		return []string{}
	}
	return values
}
