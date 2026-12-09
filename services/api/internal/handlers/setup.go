package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
)

const bootstrapBodyLimit = 16 << 10

type bootstrapper interface {
	Status(ctx context.Context) (bool, error)
	BootstrapWithSession(ctx context.Context, input auth.BootstrapInput, ipAddress, userAgent string) (auth.BootstrapResult, auth.SessionCredentials, error)
	BootstrapLDAPWithSession(ctx context.Context, identity auth.ProviderIdentity, ipAddress, userAgent string) (auth.BootstrapResult, auth.SessionCredentials, error)
}

type SetupHandler struct {
	bootstrapper bootstrapper
	logger       zerolog.Logger
	secureCookie bool
	ldap         *setupLDAP
}

type setupLDAP struct {
	provider auth.Provider
	origin   string
	limiter  auth.FailureLimiter
}

type bootstrapRequest struct {
	Email            string                `json:"email"`
	DisplayName      string                `json:"displayName"`
	Password         string                `json:"password"`
	OrganizationName string                `json:"organizationName"` // Accepted from earlier Console builds.
	LDAP             *auth.LDAPCredentials `json:"ldap"`
}

type setupStatusResponse struct {
	Initialized bool   `json:"initialized"`
	LDAPLabel   string `json:"ldapLabel,omitempty"`
}

func NewSetupHandler(bootstrapper bootstrapper, logger zerolog.Logger, secureCookie bool) *SetupHandler {
	return &SetupHandler{bootstrapper: bootstrapper, logger: logger, secureCookie: secureCookie}
}

func (handler *SetupHandler) EnableLDAP(provider auth.Provider, origin string, limiter auth.FailureLimiter) {
	handler.ldap = &setupLDAP{provider: provider, origin: origin, limiter: limiter}
}

func (handler *SetupHandler) Status(writer http.ResponseWriter, request *http.Request) {
	initialized, err := handler.bootstrapper.Status(request.Context())
	if err != nil {
		handler.internalError(writer, request, err)
		return
	}
	response := setupStatusResponse{Initialized: initialized}
	if !initialized && handler.ldap != nil {
		response.LDAPLabel = handler.ldap.provider.Label
	}
	writeJSON(writer, http.StatusOK, response)
}

func (handler *SetupHandler) Bootstrap(writer http.ResponseWriter, request *http.Request) {
	var payload bootstrapRequest
	if !decodeJSONBody(writer, request, &payload) {
		return
	}
	if payload.LDAP != nil {
		handler.bootstrapLDAP(writer, request, payload)
		return
	}

	result, credentials, err := handler.bootstrapper.BootstrapWithSession(request.Context(), auth.BootstrapInput{
		Email:       payload.Email,
		DisplayName: payload.DisplayName,
		Password:    payload.Password,
	}, remoteIPAddress(request), request.UserAgent())
	handler.writeBootstrapResult(writer, request, result, credentials, err)
}

func (handler *SetupHandler) bootstrapLDAP(writer http.ResponseWriter, request *http.Request, payload bootstrapRequest) {
	ctx := request.Context()
	initialized, err := handler.bootstrapper.Status(ctx)
	if err != nil {
		handler.internalError(writer, request, err)
		return
	}
	if initialized {
		handler.writeBootstrapResult(writer, request, auth.BootstrapResult{}, auth.SessionCredentials{}, auth.ErrAlreadyInitialized)
		return
	}
	settings := handler.ldap
	if settings == nil {
		httpx.WriteError(writer, request, http.StatusForbidden, "SETUP_METHOD_UNAVAILABLE", "LDAP setup is unavailable for this instance.")
		return
	}
	if request.Header.Get("Origin") != settings.origin {
		httpx.WriteError(writer, request, http.StatusForbidden, "CSRF_FAILED", "Request origin could not be verified.")
		return
	}
	if payload.Password != "" || payload.Email != "" || payload.DisplayName != "" {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "LDAP setup accepts only directory credentials.")
		return
	}
	ip := remoteIPAddress(request)
	account := settings.provider.ID + ":" + strings.ToLower(strings.TrimSpace(payload.LDAP.Username))
	if !settings.limiter.Allow(ctx, ip, account) {
		httpx.WriteError(writer, request, http.StatusTooManyRequests, "LOGIN_RATE_LIMITED", "Too many login attempts. Try again later.")
		return
	}
	identity, err := auth.AuthenticateLDAP(settings.provider, payload.LDAP.Username, payload.LDAP.Password)
	if err != nil {
		settings.limiter.Failed(ctx, ip, account)
		httpx.WriteError(writer, request, http.StatusUnauthorized, "INVALID_CREDENTIALS", "Directory credentials are invalid.")
		return
	}
	settings.limiter.Succeeded(ctx, account)
	result, credentials, err := handler.bootstrapper.BootstrapLDAPWithSession(ctx, identity, ip, request.UserAgent())
	handler.writeBootstrapResult(writer, request, result, credentials, err)
}

func (handler *SetupHandler) writeBootstrapResult(writer http.ResponseWriter, request *http.Request, result auth.BootstrapResult, credentials auth.SessionCredentials, err error) {
	if err != nil {
		var validationError *auth.ValidationError
		switch {
		case errors.As(err, &validationError):
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", bootstrapValidationMessage(validationError.Field))
		case errors.Is(err, auth.ErrAlreadyInitialized):
			httpx.WriteError(writer, request, http.StatusConflict, "ALREADY_INITIALIZED", "This instance is already initialized.")
		default:
			handler.internalError(writer, request, err)
		}
		return
	}
	setAuthenticationCookies(writer, credentials, handler.secureCookie)
	writeJSON(writer, http.StatusCreated, map[string]string{
		"userId":         result.UserID.String(),
		"organizationId": result.OrganizationID.String(),
	})
}

func bootstrapValidationMessage(field string) string {
	switch field {
	case "email":
		return "Invalid email address."
	case "displayName":
		return "Invalid display name."
	case "password":
		return "Password does not meet requirements."
	default:
		return "Invalid bootstrap input."
	}
}

func (handler *SetupHandler) internalError(writer http.ResponseWriter, request *http.Request, err error) {
	handler.logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("setup request failed")
	httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
}

// writeJSON serialises before touching the status line. Encoding straight into
// the writer would commit a success status and then abort mid-body, so a
// payload holding an unencodable value such as NaN would reach the client as a
// truncated 200 instead of an error.
func writeJSON(writer http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		writer.Header().Set("Content-Type", "application/json; charset=utf-8")
		writer.Header().Set("Cache-Control", "no-store")
		writer.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(writer).Encode(httpx.ErrorEnvelope{
			Error: httpx.ErrorBody{Code: "INTERNAL_ERROR", Message: "An internal error occurred."},
		})
		return
	}
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	writer.WriteHeader(status)
	_, _ = writer.Write(append(body, '\n'))
}
