package replay

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeStoredDefaultsForEmptyDocument(t *testing.T) {
	got := NormalizeStored(Settings{})
	if got.Enabled {
		t.Fatal("default replay must be disabled")
	}
	if got.PrivacyMode != PrivacyModeBalanced {
		t.Fatalf("privacyMode = %q, want %q", got.PrivacyMode, PrivacyModeBalanced)
	}
	if got.EffectiveErrorSampleRate() != 1.0 {
		t.Fatalf("errorSampleRate = %v, want 1.0", got.EffectiveErrorSampleRate())
	}
	if got.PreErrorBufferSeconds != 60 || got.PostErrorCaptureSeconds != 30 || got.MaxSessionDurationSeconds != 300 {
		t.Fatalf("unexpected default durations: %+v", got)
	}
}

func TestSettingsValidationAndNormalization(t *testing.T) {
	rate := 0.25
	s := Settings{
		Enabled:                   true,
		ErrorSampleRate:           &rate,
		PrivacyMode:               " STRICT ",
		MaskSelectors:             []string{" .secret ", ".secret", ""},
		UnmaskSelectors:           []string{"[data-public]"},
		BlockSelectors:            []string{".credit-card"},
		PreErrorBufferSeconds:     45,
		PostErrorCaptureSeconds:   0,
		MaxSessionDurationSeconds: 180,
	}.Normalize()

	if err := s.Validate(); err != nil {
		t.Fatalf("Validate() unexpected error: %v", err)
	}
	if s.PrivacyMode != PrivacyModeStrict {
		t.Fatalf("privacyMode = %q, want strict", s.PrivacyMode)
	}
	if len(s.MaskSelectors) != 1 || s.MaskSelectors[0] != ".secret" {
		t.Fatalf("maskSelectors = %#v, want [.secret]", s.MaskSelectors)
	}
	if s.PostErrorCaptureSeconds != 0 {
		t.Fatalf("explicit 0 postErrorCaptureSeconds was overwritten: %d", s.PostErrorCaptureSeconds)
	}

	badRate := 1.5
	invalid := s
	invalid.ErrorSampleRate = &badRate
	if err := invalid.Validate(); !errors.Is(err, ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for out-of-range rate, got %v", err)
	}

	ctrl := s
	ctrl.MaskSelectors = []string{"bad\nselector"}
	if err := ctrl.Validate(); !errors.Is(err, ErrInvalidSettings) {
		t.Fatalf("expected ErrInvalidSettings for control chars, got %v", err)
	}
}

func TestClientProjectionRespectsStorageAndEmergencySampling(t *testing.T) {
	rate := 0.8
	settings := Settings{
		Enabled:         true,
		ErrorSampleRate: &rate,
		PrivacyMode:     PrivacyModeBalanced,
	}

	disabled := settings.ClientProjection(false, nil)
	if disabled.Available || disabled.Enabled {
		t.Fatalf("expected disabled when storage unavailable: %+v", disabled)
	}

	emergency := 0.1
	throttled := settings.ClientProjection(true, &emergency)
	if !throttled.Available || !throttled.Enabled || throttled.ErrorSampleRate != 0.1 {
		t.Fatalf("expected emergency scaled sample rate 0.1, got %+v", throttled)
	}

	zero := 0.0
	hardStopped := settings.ClientProjection(true, &zero)
	if hardStopped.Enabled {
		t.Fatalf("expected disabled when emergency sample rate is 0: %+v", hardStopped)
	}
}

func TestObjectKeyIsolation(t *testing.T) {
	projectID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	sessionID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	ts := time.Date(2026, 12, 28, 8, 0, 0, 0, time.UTC)

	key := ObjectKey(projectID, sessionID, ts, 3)
	want := "replays/11111111-1111-1111-1111-111111111111/2026-12-28/22222222-2222-2222-2222-222222222222/000003.json.gz"
	if key != want {
		t.Fatalf("ObjectKey = %q, want %q", key, want)
	}
	if !strings.HasPrefix(key, ObjectPrefix) {
		t.Fatalf("ObjectKey must start with %q", ObjectPrefix)
	}
}
