package handlers

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

// maxAccessTokenLifetimeDays bounds expiresInDays. A token without an expiry
// is allowed, as for upload tokens, and stays revocable at any time.
const maxAccessTokenLifetimeDays = 366

type accessTokenStore interface {
	List(context.Context, uuid.UUID) ([]metadata.AccessToken, error)
	Create(context.Context, uuid.UUID, metadata.CreateAccessTokenInput) (metadata.AccessTokenCredential, error)
	Revoke(context.Context, uuid.UUID, uuid.UUID) error
}

// AccessTokenHandler manages the signed-in person's own personal access
// tokens. It is reachable only with a Console session; a token cannot create,
// list or revoke tokens.
type AccessTokenHandler struct {
	tokens accessTokenStore
	logger zerolog.Logger
	now    func() time.Time
}

func NewAccessTokenHandler(tokens accessTokenStore, logger zerolog.Logger) *AccessTokenHandler {
	return &AccessTokenHandler{tokens: tokens, logger: logger, now: time.Now}
}

func (handler *AccessTokenHandler) List(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	tokens, err := handler.tokens.List(request.Context(), principal.UserID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"tokens": tokens})
}

type accessTokenRequest struct {
	Name           string                      `json:"name"`
	OrganizationID uuid.UUID                   `json:"organizationId"`
	Scopes         []metadata.AccessTokenScope `json:"scopes"`
	// ProjectIDs null or absent means every Project in the Organization.
	ProjectIDs    []uuid.UUID `json:"projectIds"`
	ExpiresInDays *int        `json:"expiresInDays"`
}

func (handler *AccessTokenHandler) Create(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	var payload accessTokenRequest
	if !decodeJSONBody(writer, request, &payload) {
		return
	}
	input, message := payload.input(handler.now())
	if message != "" {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", message)
		return
	}
	credential, err := handler.tokens.Create(request.Context(), principal.UserID, input)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusCreated, map[string]any{"token": credential.Token, "secret": credential.Secret})
}

func (handler *AccessTokenHandler) Revoke(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	tokenID, ok := parsePathUUID(writer, request, "tokenId")
	if !ok {
		return
	}
	if err := handler.tokens.Revoke(request.Context(), principal.UserID, tokenID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

// input validates the request and returns a public message when it is invalid.
func (payload accessTokenRequest) input(now time.Time) (metadata.CreateAccessTokenInput, string) {
	name := strings.TrimSpace(payload.Name)
	if !validName(name) || hasControl(name) {
		return metadata.CreateAccessTokenInput{}, "Token name must be 1 to 120 characters."
	}
	if payload.OrganizationID == uuid.Nil {
		return metadata.CreateAccessTokenInput{}, "An organization is required."
	}
	scopes := make([]metadata.AccessTokenScope, 0, len(payload.Scopes))
	for _, scope := range payload.Scopes {
		if !metadata.ValidAccessTokenScope(scope) {
			return metadata.CreateAccessTokenInput{}, "Unknown scope: " + string(scope) + "."
		}
		if !slices.Contains(scopes, scope) {
			scopes = append(scopes, scope)
		}
	}
	if len(scopes) == 0 {
		return metadata.CreateAccessTokenInput{}, "Choose at least one scope."
	}
	var projects []uuid.UUID
	if payload.ProjectIDs != nil {
		projects = make([]uuid.UUID, 0, len(payload.ProjectIDs))
		for _, projectID := range payload.ProjectIDs {
			if projectID != uuid.Nil && !slices.Contains(projects, projectID) {
				projects = append(projects, projectID)
			}
		}
		if len(projects) == 0 || len(projects) > metadata.MaxAccessTokenProjects {
			return metadata.CreateAccessTokenInput{}, "Choose between 1 and 100 projects, or all projects."
		}
	}
	var expiresAt *time.Time
	if payload.ExpiresInDays != nil {
		days := *payload.ExpiresInDays
		if days < 1 || days > maxAccessTokenLifetimeDays {
			return metadata.CreateAccessTokenInput{}, "Expiry must be between 1 and 366 days, or none."
		}
		value := now.Add(time.Duration(days) * 24 * time.Hour).UTC()
		expiresAt = &value
	}
	return metadata.CreateAccessTokenInput{
		OrganizationID: payload.OrganizationID, Name: name, Scopes: scopes, ProjectIDs: projects, ExpiresAt: expiresAt,
	}, ""
}
