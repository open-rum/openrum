package handlers

import (
	"errors"
	"net/http"

	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

type AccountApprovalHandler struct {
	members *metadata.InstanceMemberRepository
	logger  zerolog.Logger
}

func NewAccountApprovalHandler(members *metadata.InstanceMemberRepository, logger zerolog.Logger) *AccountApprovalHandler {
	return &AccountApprovalHandler{members: members, logger: logger}
}

type pendingAccountDTO struct {
	UserID      string `json:"userId"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
	AuthSource  string `json:"authSource"`
	CreatedAt   string `json:"createdAt"`
}

func (handler *AccountApprovalHandler) List(writer http.ResponseWriter, request *http.Request) {
	principal, _ := httpx.PrincipalFromContext(request.Context())
	role, err := handler.members.RoleForUser(request.Context(), principal.UserID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if !auth.CanInstance(role, auth.InstanceActionApproveAccounts) {
		writeControlPlaneError(writer, request, handler.logger, metadata.ErrForbidden)
		return
	}
	accounts, err := handler.members.ListPendingAccounts(request.Context())
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	response := make([]pendingAccountDTO, 0, len(accounts))
	for _, account := range accounts {
		response = append(response, pendingAccountDTO{
			UserID: account.UserID.String(), Email: account.Email, DisplayName: account.DisplayName,
			AuthSource: account.AuthSource, CreatedAt: account.CreatedAt.UTC().Format(timeFormat),
		})
	}
	writeJSON(writer, http.StatusOK, map[string]any{"accounts": response})
}

func (handler *AccountApprovalHandler) Approve(writer http.ResponseWriter, request *http.Request) {
	principal, _ := httpx.PrincipalFromContext(request.Context())
	userID, ok := parsePathUUID(writer, request, "userId")
	if !ok {
		return
	}
	err := handler.members.ApproveAccount(request.Context(), principal.UserID, userID)
	if errors.Is(err, metadata.ErrDefaultOrganizationUnavailable) {
		httpx.WriteError(writer, request, http.StatusConflict, "DEFAULT_ORGANIZATION_UNAVAILABLE", "The original organization could not be identified.")
		return
	}
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}
