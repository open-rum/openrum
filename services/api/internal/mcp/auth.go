package mcp

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/search"
)

// errProjectAccess hides whether a Project exists: unknown, foreign and out-of-scope
// Projects all read the same.
var errProjectAccess = errors.New("project not found, or this access token cannot read it")

var errUnauthenticated = errors.New("a personal access token is required")

// principal returns the access token of the request.
func principal(ctx context.Context) (metadata.AccessTokenPrincipal, error) {
	token, ok := httpx.AccessTokenFromContext(ctx)
	if !ok {
		return metadata.AccessTokenPrincipal{}, errUnauthenticated
	}
	return token, nil
}

// authorizeOrganization checks a scope that is not about one Project, such as listing them.
func (service *service) authorizeOrganization(ctx context.Context, action auth.Action) (metadata.AccessTokenPrincipal, error) {
	token, err := principal(ctx)
	if err != nil {
		return metadata.AccessTokenPrincipal{}, err
	}
	if err := auth.AuthorizeToken(token.Role, token.Scopes, action); err != nil {
		return metadata.AccessTokenPrincipal{}, fmt.Errorf("this access token does not allow %s", action)
	}
	return token, nil
}

// authorizeProject resolves rawProjectID for the token's owner: the Project must be inside
// the token's Organization and Project list, the owner must still reach it, and the owner's
// current role intersected with the token scopes must allow action.
func (service *service) authorizeProject(ctx context.Context, rawProjectID string, action auth.Action) (metadata.AccessTokenPrincipal, metadata.ProjectAccess, error) {
	token, err := principal(ctx)
	if err != nil {
		return metadata.AccessTokenPrincipal{}, metadata.ProjectAccess{}, err
	}
	projectID, err := uuid.Parse(strings.TrimSpace(rawProjectID))
	if err != nil || !token.AllowsProject(projectID) {
		return metadata.AccessTokenPrincipal{}, metadata.ProjectAccess{}, errProjectAccess
	}
	access, err := service.Projects.GetForUser(ctx, token.UserID, projectID)
	if errors.Is(err, metadata.ErrNotFound) || (err == nil && access.Project.OrganizationID != token.OrganizationID) {
		return metadata.AccessTokenPrincipal{}, metadata.ProjectAccess{}, errProjectAccess
	}
	if err != nil {
		return metadata.AccessTokenPrincipal{}, metadata.ProjectAccess{}, service.unavailable(ctx, "project lookup", err)
	}
	if err := auth.AuthorizeToken(access.Role, token.Scopes, action); err != nil {
		return metadata.AccessTokenPrincipal{}, metadata.ProjectAccess{}, fmt.Errorf("this access token does not allow %s on this project", action)
	}
	return token, access, nil
}

// unavailable logs a dependency failure and returns a message that reveals nothing about it.
func (service *service) unavailable(ctx context.Context, what string, err error) error {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errors.New("the query exceeded its time budget; shorten the time range or add filters")
	}
	token, _ := httpx.AccessTokenFromContext(ctx)
	service.Logger.Error().Err(err).Str("token_id", token.TokenID.String()).Str("query", what).Msg("mcp tool query failed")
	return fmt.Errorf("%s is temporarily unavailable", what)
}

// invalid explains a rejected argument, keeping a search error's position when there is one.
func invalid(message string, err error) error {
	var searchErr *search.Error
	if errors.As(err, &searchErr) {
		return fmt.Errorf("invalid query: %s", searchErr.Error())
	}
	return errors.New(message)
}

// window resolves an optional RFC 3339 range. A missing end is now; a missing start is
// fallback before the end.
func (service *service) window(rawFrom, rawTo string, fallback time.Duration) (time.Time, time.Time, error) {
	to := service.now().UTC()
	if strings.TrimSpace(rawTo) != "" {
		parsed, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(rawTo))
		if err != nil {
			return time.Time{}, time.Time{}, errors.New("to must be an RFC 3339 time, such as 2026-12-08T00:00:00Z")
		}
		to = parsed.UTC()
	}
	from := to.Add(-fallback)
	if strings.TrimSpace(rawFrom) != "" {
		parsed, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(rawFrom))
		if err != nil {
			return time.Time{}, time.Time{}, errors.New("from must be an RFC 3339 time, such as 2026-12-08T00:00:00Z")
		}
		from = parsed.UTC()
	}
	if !from.Before(to) {
		return time.Time{}, time.Time{}, errors.New("from must be before to")
	}
	return from, to, nil
}

const maxRawEventsWindow = 7 * 24 * time.Hour

var errRawEventsWindowTooLong = errors.New("time range must be at most 7 days for raw event queries; shorten the range to 7 days or less, or use query_metrics for aggregated trends up to 30 days")

// rawEventsWindow resolves a time range for MCP tools that can read raw rum_events rows,
// capping the span to 7 days while keeping the 24-hour default.
func (service *service) rawEventsWindow(rawFrom, rawTo string, fallback time.Duration) (time.Time, time.Time, error) {
	from, to, err := service.window(rawFrom, rawTo, fallback)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	if to.Sub(from) > maxRawEventsWindow {
		return time.Time{}, time.Time{}, errRawEventsWindowTooLong
	}
	return from, to, nil
}

// pageSize applies a tool's default and the shared ceiling of 100.
func pageSize(requested, fallback int) int {
	if requested <= 0 {
		return fallback
	}
	return min(requested, maxPageSize)
}

const maxPageSize = 100

func formatTime(value time.Time) string { return value.UTC().Format(time.RFC3339Nano) }

// quoteSearchValue quotes a value for the shared search language.
func quoteSearchValue(value string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(value) + `"`
}

// joinSearch ANDs search conditions, skipping empty ones.
func joinSearch(parts ...string) string {
	kept := make([]string, 0, len(parts))
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			kept = append(kept, part)
		}
	}
	return strings.Join(kept, " ")
}
