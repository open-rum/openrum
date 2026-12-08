package metadata

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	AccessTokenPrefix       = "orpat_"
	accessTokenPrefixLength = 14
	// MaxAccessTokenProjects bounds a token's explicit Project list.
	MaxAccessTokenProjects = 100
)

// AccessTokenScope is the coarse upper bound a personal access token places on
// its owner's rights. internal/auth maps each scope to the actions it allows.
type AccessTokenScope string

const (
	ScopeRead         AccessTokenScope = "read"
	ScopeIssuesWrite  AccessTokenScope = "issues:write"
	ScopeProjectWrite AccessTokenScope = "project:write"
	ScopeAlertsWrite  AccessTokenScope = "alerts:write"
)

// AccessTokenScopes lists every scope in display order.
var AccessTokenScopes = []AccessTokenScope{ScopeRead, ScopeIssuesWrite, ScopeProjectWrite, ScopeAlertsWrite}

func ValidAccessTokenScope(scope AccessTokenScope) bool {
	return slices.Contains(AccessTokenScopes, scope)
}

var ErrInvalidAccessToken = errors.New("invalid access token")

// AccessToken is a personal credential for one Organization. ProjectIDs nil
// means every Project the owner can reach there.
type AccessToken struct {
	ID               uuid.UUID          `json:"id"`
	OrganizationID   uuid.UUID          `json:"organizationId"`
	OrganizationName string             `json:"organizationName"`
	Name             string             `json:"name"`
	TokenPrefix      string             `json:"tokenPrefix"`
	Scopes           []AccessTokenScope `json:"scopes"`
	ProjectIDs       []uuid.UUID        `json:"projectIds"`
	ExpiresAt        *time.Time         `json:"expiresAt"`
	CreatedAt        time.Time          `json:"createdAt"`
	LastUsedAt       *time.Time         `json:"lastUsedAt"`
	RevokedAt        *time.Time         `json:"revokedAt"`
}

type AccessTokenCredential struct {
	Token  AccessToken
	Secret string
}

type CreateAccessTokenInput struct {
	OrganizationID uuid.UUID
	Name           string
	Scopes         []AccessTokenScope
	ProjectIDs     []uuid.UUID
	ExpiresAt      *time.Time
}

// AccessTokenPrincipal is the identity of an authenticated token request. Role
// is the owner's Organization role at the time of the request.
type AccessTokenPrincipal struct {
	TokenID        uuid.UUID
	UserID         uuid.UUID
	OrganizationID uuid.UUID
	Role           OrganizationRole
	Scopes         []AccessTokenScope
	ProjectIDs     []uuid.UUID
}

// HasScope reports whether the token carries scope.
func (principal AccessTokenPrincipal) HasScope(scope AccessTokenScope) bool {
	return slices.Contains(principal.Scopes, scope)
}

// AllowsProject reports whether the token reaches projectID by its own bounds.
// Membership is still checked separately for every request.
func (principal AccessTokenPrincipal) AllowsProject(projectID uuid.UUID) bool {
	return principal.ProjectIDs == nil || slices.Contains(principal.ProjectIDs, projectID)
}

type AccessTokenRepository struct {
	database *sql.DB
	now      func() time.Time
}

func NewAccessTokenRepository(database *sql.DB) *AccessTokenRepository {
	return &AccessTokenRepository{database: database, now: time.Now}
}

const accessTokenColumns = `t.id, t.organization_id, o.name, t.name, t.token_prefix, to_json(t.scopes), to_json(t.project_ids),
	t.expires_at, t.created_at, t.last_used_at, t.revoked_at`

func scanAccessToken(scanner rowScanner) (AccessToken, error) {
	var token AccessToken
	var scopesJSON, projectsJSON []byte
	if err := scanner.Scan(&token.ID, &token.OrganizationID, &token.OrganizationName, &token.Name, &token.TokenPrefix,
		&scopesJSON, &projectsJSON, &token.ExpiresAt, &token.CreatedAt, &token.LastUsedAt, &token.RevokedAt); err != nil {
		return AccessToken{}, err
	}
	if err := json.Unmarshal(scopesJSON, &token.Scopes); err != nil {
		return AccessToken{}, fmt.Errorf("decode access token scopes: %w", err)
	}
	if err := decodeTokenProjects(projectsJSON, &token.ProjectIDs); err != nil {
		return AccessToken{}, err
	}
	return token, nil
}

// decodeTokenProjects leaves destination nil for a NULL column, which means
// every Project.
func decodeTokenProjects(raw []byte, destination *[]uuid.UUID) error {
	if len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, destination); err != nil {
		return fmt.Errorf("decode access token projects: %w", err)
	}
	return nil
}

// List returns the caller's own tokens, active ones first.
func (repository *AccessTokenRepository) List(ctx context.Context, userID uuid.UUID) ([]AccessToken, error) {
	rows, err := repository.database.QueryContext(ctx,
		`SELECT `+accessTokenColumns+`
		 FROM personal_access_tokens t JOIN organizations o ON o.id=t.organization_id
		 WHERE t.user_id=$1
		 ORDER BY t.revoked_at NULLS FIRST, t.created_at DESC, t.id`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	tokens := make([]AccessToken, 0)
	for rows.Next() {
		token, err := scanAccessToken(rows)
		if err != nil {
			return nil, err
		}
		tokens = append(tokens, token)
	}
	return tokens, rows.Err()
}

// Create stores only the SHA-256 of a fresh secret; the plaintext is returned
// once. The caller must be a member of the Organization, and every listed
// Project must belong to it. Input is expected to be validated by the caller;
// the database constraints are the last line.
func (repository *AccessTokenRepository) Create(ctx context.Context, userID uuid.UUID, input CreateAccessTokenInput) (AccessTokenCredential, error) {
	randomBytes := make([]byte, 32)
	if _, err := rand.Read(randomBytes); err != nil {
		return AccessTokenCredential{}, fmt.Errorf("generate access token: %w", err)
	}
	secret := AccessTokenPrefix + base64.RawURLEncoding.EncodeToString(randomBytes)
	digest := sha256.Sum256([]byte(secret))
	transaction, err := repository.database.BeginTx(ctx, nil)
	if err != nil {
		return AccessTokenCredential{}, err
	}
	defer func() { _ = transaction.Rollback() }()
	if _, err := lockMembership(ctx, transaction, input.OrganizationID, userID); err != nil {
		return AccessTokenCredential{}, err
	}
	var projects any
	if input.ProjectIDs != nil {
		texts := make([]string, len(input.ProjectIDs))
		for index, projectID := range input.ProjectIDs {
			texts[index] = projectID.String()
		}
		var found int
		if err := transaction.QueryRowContext(ctx,
			`SELECT count(*) FROM projects WHERE organization_id=$1 AND status<>'deleting' AND id = ANY($2::uuid[])`,
			input.OrganizationID, texts).Scan(&found); err != nil {
			return AccessTokenCredential{}, err
		}
		if found != len(input.ProjectIDs) {
			return AccessTokenCredential{}, ErrNotFound
		}
		projects = texts
	}
	scopes := make([]string, len(input.Scopes))
	for index, scope := range input.Scopes {
		scopes[index] = string(scope)
	}
	tokenID := uuid.New()
	row := transaction.QueryRowContext(ctx,
		`WITH inserted AS (
		   INSERT INTO personal_access_tokens (id, user_id, organization_id, name, token_prefix, token_hash, scopes, project_ids, expires_at)
		   VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::uuid[],$9)
		   RETURNING *
		 )
		 SELECT `+accessTokenColumns+` FROM inserted t JOIN organizations o ON o.id=t.organization_id`,
		tokenID, userID, input.OrganizationID, input.Name, secret[:accessTokenPrefixLength], digest[:], scopes, projects, input.ExpiresAt)
	token, err := scanAccessToken(row)
	if err != nil {
		return AccessTokenCredential{}, translateConstraintError(err)
	}
	if err := insertAudit(ctx, transaction, input.OrganizationID, userID, "access_token.created", "access_token", token.ID); err != nil {
		return AccessTokenCredential{}, err
	}
	if err := transaction.Commit(); err != nil {
		return AccessTokenCredential{}, err
	}
	return AccessTokenCredential{Token: token, Secret: secret}, nil
}

// Revoke is idempotent and only reaches the caller's own tokens; anyone
// else's token is reported as not found.
func (repository *AccessTokenRepository) Revoke(ctx context.Context, userID, tokenID uuid.UUID) error {
	transaction, err := repository.database.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = transaction.Rollback() }()
	var organizationID uuid.UUID
	var revokedAt *time.Time
	err = transaction.QueryRowContext(ctx,
		"SELECT organization_id, revoked_at FROM personal_access_tokens WHERE id=$1 AND user_id=$2 FOR UPDATE", tokenID, userID,
	).Scan(&organizationID, &revokedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if revokedAt != nil {
		return transaction.Commit()
	}
	if _, err := transaction.ExecContext(ctx, "UPDATE personal_access_tokens SET revoked_at=now() WHERE id=$1", tokenID); err != nil {
		return err
	}
	if err := insertAudit(ctx, transaction, organizationID, userID, "access_token.revoked", "access_token", tokenID); err != nil {
		return err
	}
	return transaction.Commit()
}

// Authenticate resolves an active, unexpired token whose owner is an active,
// approved member of the token's Organization. The role returned is the one
// the owner holds now, so a demotion narrows the token immediately and a
// removal disables it. last_used_at is written at most once a minute.
func (repository *AccessTokenRepository) Authenticate(ctx context.Context, secret string) (AccessTokenPrincipal, error) {
	if !strings.HasPrefix(secret, AccessTokenPrefix) || len(secret) > 128 {
		return AccessTokenPrincipal{}, ErrInvalidAccessToken
	}
	digest := sha256.Sum256([]byte(secret))
	var principal AccessTokenPrincipal
	var scopesJSON, projectsJSON []byte
	err := repository.database.QueryRowContext(ctx,
		`SELECT t.id, t.user_id, t.organization_id, m.role, to_json(t.scopes), to_json(t.project_ids)
		 FROM personal_access_tokens t
		 JOIN users u ON u.id=t.user_id
		 JOIN organization_members m ON m.organization_id=t.organization_id AND m.user_id=t.user_id
		 WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > $2)
		   AND u.status='active' AND u.access_status<>'pending'`, digest[:], repository.now(),
	).Scan(&principal.TokenID, &principal.UserID, &principal.OrganizationID, &principal.Role, &scopesJSON, &projectsJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return AccessTokenPrincipal{}, ErrInvalidAccessToken
	}
	if err != nil {
		return AccessTokenPrincipal{}, err
	}
	if err := json.Unmarshal(scopesJSON, &principal.Scopes); err != nil {
		return AccessTokenPrincipal{}, fmt.Errorf("decode access token scopes: %w", err)
	}
	if err := decodeTokenProjects(projectsJSON, &principal.ProjectIDs); err != nil {
		return AccessTokenPrincipal{}, err
	}
	if _, err := repository.database.ExecContext(ctx,
		"UPDATE personal_access_tokens SET last_used_at=now() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
		principal.TokenID); err != nil {
		return AccessTokenPrincipal{}, err
	}
	return principal, nil
}
