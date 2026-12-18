package realtime

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestChannelFormatAndNilBrokerNoOp(t *testing.T) {
	projectID := uuid.MustParse("11111111-2222-3333-4444-555555555555")
	if got := Channel(projectID); got != "openrum:realtime:events:11111111-2222-3333-4444-555555555555" {
		t.Fatalf("unexpected channel: %q", got)
	}
	var nilBroker *RedisBroker
	if err := nilBroker.PublishBatch(context.Background(), projectID, 5, true); err != nil {
		t.Fatalf("nil broker publish should be a no-op, got %v", err)
	}
	if _, _, err := nilBroker.Subscribe(context.Background(), projectID); err == nil {
		t.Fatal("expected error subscribing with nil broker")
	}
}

func TestBatchSignalJSONRoundTrip(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Millisecond)
	original := BatchSignal{Count: 12, HasError: true, At: now}
	raw, err := json.Marshal(original)
	if err != nil {
		t.Fatal(err)
	}
	var decoded BatchSignal
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.Count != 12 || !decoded.HasError || !decoded.At.Equal(now) {
		t.Fatalf("unexpected decoded signal: %+v", decoded)
	}
}
