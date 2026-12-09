package handlers

import (
	"net/http"
	"sync"
	"time"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/versioncheck"
)

type SystemVersionHandler struct {
	members adminOverviewRoles
	checker *versioncheck.Checker
}

type systemVersionResponse struct {
	CurrentVersion  string  `json:"currentVersion"`
	CheckEnabled    bool    `json:"checkEnabled"`
	DocsURL         string  `json:"docsUrl,omitempty"`
	LatestVersion   string  `json:"latestVersion,omitempty"`
	UpdateAvailable *bool   `json:"updateAvailable,omitempty"`
	ReleaseURL      string  `json:"releaseUrl,omitempty"`
	PublishedAt     *string `json:"publishedAt,omitempty"`
	CheckStatus     string  `json:"checkStatus,omitempty"`
	Deployment      string  `json:"deployment,omitempty"`
}

type adminUpdateResponse struct {
	LatestVersion   string  `json:"latestVersion,omitempty"`
	UpdateAvailable bool    `json:"updateAvailable"`
	ReleaseURL      string  `json:"releaseUrl,omitempty"`
	PublishedAt     *string `json:"publishedAt,omitempty"`
	CheckStatus     string  `json:"checkStatus"`
	CheckEnabled    bool    `json:"checkEnabled"`
}

func NewSystemVersionHandler(
	members adminOverviewRoles,
	checker *versioncheck.Checker,
) *SystemVersionHandler {
	return &SystemVersionHandler{members: members, checker: checker}
}

// Current is public: it reports only the running version and how the instance is
// deployed, which the upgrade script uses to verify the result.
func (handler *SystemVersionHandler) Current(writer http.ResponseWriter, _ *http.Request) {
	response := map[string]string{"currentVersion": handler.checker.CurrentVersion()}
	if deployment := handler.checker.Deployment(); deployment != "" {
		response["deployment"] = deployment
	}
	writeJSON(writer, http.StatusOK, response)
}

func (handler *SystemVersionHandler) Get(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}

	ctx := request.Context()
	response := systemVersionResponse{
		CurrentVersion: handler.checker.CurrentVersion(),
		CheckEnabled:   handler.checker.CheckEnabled(),
	}

	role, err := handler.members.RoleForUser(ctx, principal.UserID)
	if err != nil || auth.AuthorizeInstance(role, auth.InstanceActionRead) != nil {
		response.DocsURL = handler.checker.ResolveDocsURL(ctx)
		writeJSON(writer, http.StatusOK, response)
		return
	}

	var (
		wait   sync.WaitGroup
		result versioncheck.Result
		docs   string
	)
	wait.Add(2)
	go func() {
		defer wait.Done()
		result = handler.checker.Check(ctx)
	}()
	go func() {
		defer wait.Done()
		docs = handler.checker.ResolveDocsURL(ctx)
	}()
	wait.Wait()

	updateAvailable := result.UpdateAvailable
	response.DocsURL = docs
	response.UpdateAvailable = &updateAvailable
	response.LatestVersion = result.LatestVersion
	response.ReleaseURL = result.ReleaseURL
	response.CheckStatus = result.CheckStatus
	response.Deployment = handler.checker.Deployment()
	if result.PublishedAt != nil {
		formatted := result.PublishedAt.UTC().Format(time.RFC3339)
		response.PublishedAt = &formatted
	}
	writeJSON(writer, http.StatusOK, response)
}

func versionUpdatePayload(result versioncheck.Result) adminUpdateResponse {
	payload := adminUpdateResponse{
		LatestVersion:   result.LatestVersion,
		UpdateAvailable: result.UpdateAvailable,
		ReleaseURL:      result.ReleaseURL,
		CheckStatus:     result.CheckStatus,
		CheckEnabled:    result.CheckEnabled,
	}
	if result.PublishedAt != nil {
		formatted := result.PublishedAt.UTC().Format(time.RFC3339)
		payload.PublishedAt = &formatted
	}
	return payload
}
