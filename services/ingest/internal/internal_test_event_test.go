package ingestservice

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/event"
	"openrum/internal/ingest"
)

type fakeSyntheticPublisher struct {
	queued *ingest.QueuedEnvelope
	err    error
}

func (f *fakeSyntheticPublisher) Publish(_ context.Context, queued ingest.QueuedEnvelope) error {
	f.queued = &queued
	return f.err
}

func TestInternalTestEventHandlerAcceptsAndStampsSyntheticEnvelope(t *testing.T) {
	acceptedAt := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	envelope, err := event.NewSyntheticEnvelope("production", acceptedAt)
	if err != nil {
		t.Fatal(err)
	}
	payload := ingest.QueuedEnvelope{
		ProjectID:      uuid.New(),
		OrganizationID: uuid.New(),
		ReceivedAt:     acceptedAt,
		Synthetic:      false, // handler must enforce Synthetic=true
		Envelope:       envelope,
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}

	publisher := &fakeSyntheticPublisher{}
	handler := NewInternalTestEventHandler(publisher, zerolog.Nop())
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/internal/v1/test-event", bytes.NewReader(encoded))
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)

	if res.Code != http.StatusAccepted {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	if publisher.queued == nil || !publisher.queued.Synthetic ||
		publisher.queued.QueueSchemaVersion != ingest.QueueSchemaVersion ||
		publisher.queued.ProjectID != payload.ProjectID ||
		publisher.queued.Origin != "https://openrum.invalid" {
		t.Fatalf("published=%+v", publisher.queued)
	}
}

func TestInternalTestEventHandlerRejectsNonSyntheticPayloadAndPropagatesBrokerError(t *testing.T) {
	publisher := &fakeSyntheticPublisher{}
	handler := NewInternalTestEventHandler(publisher, zerolog.Nop())

	// Non-synthetic SDK name must be rejected.
	badPayload, _ := json.Marshal(ingest.QueuedEnvelope{
		ProjectID:      uuid.New(),
		OrganizationID: uuid.New(),
		Envelope: event.EnvelopeV1{
			SDK:     event.SDK{Name: "browser-sdk", Version: "1.0"},
			Context: event.EventContext{Page: event.PageContext{Route: "/home"}},
			Events:  []event.EventV1{{EventID: uuid.NewString()}},
		},
	})
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/internal/v1/test-event", bytes.NewReader(badPayload))
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest || publisher.queued != nil {
		t.Fatalf("expected 400 without publish, got status=%d queued=%v", res.Code, publisher.queued)
	}

	// Broker failure returns 503 with Retry-After.
	envelope, _ := event.NewSyntheticEnvelope("production", time.Now().UTC())
	goodPayload, _ := json.Marshal(ingest.QueuedEnvelope{
		ProjectID:      uuid.New(),
		OrganizationID: uuid.New(),
		Envelope:       envelope,
	})
	publisher.err = errors.New("kafka unavailable")
	req = httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/internal/v1/test-event", bytes.NewReader(goodPayload))
	res = httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusServiceUnavailable || res.Header().Get("Retry-After") != "1" {
		t.Fatalf("status=%d retry-after=%q body=%s", res.Code, res.Header().Get("Retry-After"), res.Body.String())
	}
}
