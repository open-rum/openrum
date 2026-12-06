package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
)

type stubBootstrapper struct {
	initialized bool
	statusErr   error
	result      auth.BootstrapResult
	credentials auth.SessionCredentials
	err         error
	lastInput   auth.BootstrapInput
}

func (stub *stubBootstrapper) Status(context.Context) (bool, error) {
	return stub.initialized, stub.statusErr
}

func (stub *stubBootstrapper) BootstrapWithSession(_ context.Context, input auth.BootstrapInput, _, _ string) (auth.BootstrapResult, auth.SessionCredentials, error) {
	stub.lastInput = input
	if stub.err != nil {
		return auth.BootstrapResult{}, auth.SessionCredentials{}, stub.err
	}
	stub.initialized = true
	return stub.result, stub.credentials, nil
}

func TestSetupStatusReturnsOnlyInitialized(t *testing.T) {
	stub := &stubBootstrapper{initialized: false}
	handler := NewSetupHandler(stub, zerolog.Nop(), false)

	request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/setup/status", nil)
	response := httptest.NewRecorder()
	handler.Status(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body) != 1 || body["initialized"] != false {
		t.Fatalf("body = %#v, want only initialized=false", body)
	}
}

func TestSetupBootstrapWithoutTokenSucceedsAndRejectsReinitialization(t *testing.T) {
	userID := uuid.New()
	orgID := uuid.New()
	stub := &stubBootstrapper{
		result: auth.BootstrapResult{UserID: userID, OrganizationID: orgID},
		credentials: auth.SessionCredentials{
			Token:     "session-token",
			CSRFToken: "csrf-token",
			ExpiresAt: time.Now().Add(time.Hour),
		},
	}
	handler := NewSetupHandler(stub, zerolog.Nop(), false)

	payload := `{"email":"owner@example.com","displayName":"Owner","password":"A-production-password!","organizationName":"Platform"}`
	request := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/setup/bootstrap", strings.NewReader(payload))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	handler.Bootstrap(response, request)

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, body = %s, want 201", response.Code, response.Body.String())
	}
	if stub.lastInput.Email != "owner@example.com" || stub.lastInput.OrganizationName != "Platform" {
		t.Fatalf("input = %+v", stub.lastInput)
	}

	stub.err = auth.ErrAlreadyInitialized
	secondRequest := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/setup/bootstrap", strings.NewReader(payload))
	secondRequest.Header.Set("Content-Type", "application/json")
	secondResponse := httptest.NewRecorder()
	handler.Bootstrap(secondResponse, secondRequest)

	if secondResponse.Code != http.StatusConflict {
		t.Fatalf("second status = %d, want 409", secondResponse.Code)
	}
	if !strings.Contains(secondResponse.Body.String(), "ALREADY_INITIALIZED") {
		t.Fatalf("second body = %s, want ALREADY_INITIALIZED", secondResponse.Body.String())
	}
}
