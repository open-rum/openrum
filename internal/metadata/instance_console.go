package metadata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"github.com/google/uuid"
)

type InstanceConsole struct {
	OrganizationID uuid.UUID
	ProjectID      uuid.UUID
	PublicKey      string
	APISampleRate  float64
	CanView        bool
}

type InstanceConsoleRepository struct {
	database *sql.DB
}

var (
	ErrSystemOrganization     = errors.New("the default organization only holds the Console Project")
	ErrSystemProject          = errors.New("the Console Project is protected")
	ErrInstanceNotInitialized = errors.New("instance is not initialized")
)

func InstanceInitialized(ctx context.Context, database interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}) (bool, error) {
	var initialized bool
	err := database.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM users)").Scan(&initialized)
	return initialized, err
}

func LockInstanceInitialization(ctx context.Context, transaction *sql.Tx) error {
	_, err := transaction.ExecContext(ctx, "SELECT pg_advisory_xact_lock(764680621013)")
	return err
}

func NewInstanceConsoleRepository(database *sql.DB) *InstanceConsoleRepository {
	return &InstanceConsoleRepository{database: database}
}

// EnsureProject provisions a dedicated Organization for an existing Instance with an active,
// approved Instance Owner. An empty database is left for first-run setup.
func (repository *InstanceConsoleRepository) EnsureProject(ctx context.Context, publicOrigin string) error {
	transaction, err := repository.database.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = transaction.Rollback() }()
	if err := LockInstanceInitialization(ctx, transaction); err != nil {
		return err
	}
	var projectID uuid.UUID
	var managed string
	err = transaction.QueryRowContext(ctx, "SELECT project_id, COALESCE(managed_origin,'') FROM instance_console").Scan(&projectID, &managed)
	if err == nil {
		if publicOrigin == "" {
			return nil
		}
		if err := syncConsoleOrigin(ctx, transaction, projectID, managed, publicOrigin); err != nil {
			return err
		}
		return transaction.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err := lockInstanceMembership(ctx, transaction); err != nil {
		return err
	}
	// Wait for account creation and approval, including transactions that lock a user
	// before updating it. Later writes will see the Console row in the approval trigger.
	if _, err := transaction.ExecContext(ctx, "LOCK TABLE users IN EXCLUSIVE MODE"); err != nil {
		return err
	}
	var ownerID uuid.UUID
	err = transaction.QueryRowContext(ctx, `
		SELECT m.user_id FROM instance_members m
		JOIN users u ON u.id=m.user_id
		WHERE m.role='instance_owner' AND u.status='active' AND u.access_status='approved'
		ORDER BY m.user_id LIMIT 1`).Scan(&ownerID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	organizationID, err := CreateDefaultOrganization(ctx, transaction, ownerID)
	if err != nil {
		return err
	}
	if err := InitializeInstanceConsole(ctx, transaction, organizationID, ownerID, publicOrigin); err != nil {
		return err
	}
	if _, err := transaction.ExecContext(ctx, `
		INSERT INTO organization_members (organization_id, user_id, role, automatic_viewer)
		SELECT $1, id, 'viewer', true FROM users WHERE status='active' AND access_status='approved'
		ON CONFLICT (organization_id, user_id) DO NOTHING`, organizationID); err != nil {
		return err
	}
	return transaction.Commit()
}

// Only the deployment configuration can supply this value. Never trust the
// Host or Origin headers of an incoming request to expand the allowlist.
func consoleOrigin(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") ||
		parsed.Hostname() == "" || parsed.User != nil || strings.ContainsAny(raw, "*?#,") ||
		len(raw) > 2048 || (parsed.Path != "" && parsed.Path != "/") {
		return "", errors.New("invalid Console public origin")
	}
	host := strings.ToLower(parsed.Host)
	if parsed.Scheme == "https" {
		host = strings.TrimSuffix(host, ":443")
	} else {
		host = strings.TrimSuffix(host, ":80")
	}
	return parsed.Scheme + "://" + host, nil
}

// Under the initialization lock, serialize against project settings edits too.
// Replace only the entry we added. An already allowed alias remains manual
// even when it temporarily becomes the public deployment address.
func syncConsoleOrigin(ctx context.Context, tx *sql.Tx, projectID uuid.UUID, managed, raw string) error {
	origin, err := consoleOrigin(raw)
	if err != nil {
		return err
	}
	var encoded []byte
	if err := tx.QueryRowContext(ctx, "SELECT to_json(allowed_origins) FROM projects WHERE id=$1 FOR UPDATE", projectID).Scan(&encoded); err != nil {
		return err
	}
	var current []string
	if err := json.Unmarshal(encoded, &current); err != nil {
		return err
	}
	if managed == origin && slices.Contains(current, origin) {
		return nil
	}
	next := make([]string, 0, len(current)+1)
	alreadyAllowed := false
	for _, entry := range current {
		if managed != "" && entry == managed {
			continue
		}
		value, err := consoleOrigin(entry)
		if err == nil && value == origin {
			alreadyAllowed = true
		}
		next = append(next, entry)
	}
	var newManaged *string
	if !alreadyAllowed {
		next = append(next, origin)
		newManaged = &origin
	}
	if !slices.Equal(next, current) {
		if _, err := tx.ExecContext(ctx, "UPDATE projects SET allowed_origins=$2, updated_at=now() WHERE id=$1", projectID, next); err != nil {
			return err
		}
	}
	if managed != "" || !alreadyAllowed {
		_, err = tx.ExecContext(ctx, "UPDATE instance_console SET managed_origin=$2 WHERE project_id=$1", projectID, newManaged)
	}
	return err
}

func CreateDefaultOrganization(ctx context.Context, transaction *sql.Tx, ownerID uuid.UUID) (uuid.UUID, error) {
	const baseSlug = "openrum"
	slug := baseSlug
	organizationID := uuid.New()
	for suffix := 2; ; suffix++ {
		inserted, err := transaction.ExecContext(ctx, `
			INSERT INTO organizations (id, name, slug, created_by) VALUES ($1, 'OpenRUM', $2, $3)
			ON CONFLICT (slug) DO NOTHING`, organizationID, slug, ownerID)
		if err != nil {
			return uuid.Nil, err
		}
		if count, err := inserted.RowsAffected(); err != nil {
			return uuid.Nil, err
		} else if count == 1 {
			break
		}
		slug = fmt.Sprintf("%s-%d", baseSlug, suffix)
	}
	_, err := transaction.ExecContext(ctx, `
		INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')`, organizationID, ownerID)
	return organizationID, err
}

func InitializeInstanceConsole(ctx context.Context, transaction *sql.Tx, organizationID, ownerID uuid.UUID, publicOrigin string) error {
	origins := []string{}
	if publicOrigin != "" {
		origin, err := consoleOrigin(publicOrigin)
		if err != nil {
			return err
		}
		publicOrigin = origin
		origins = []string{origin}
	}
	project, _, err := insertProject(ctx, transaction, ownerID, CreateProjectInput{
		OrganizationID: organizationID, Name: "OpenRUM Console", Slug: "openrum-console",
		Description: "我监控我自己",
		SDKPlatform: SDKPlatformReact, AllowedOrigins: origins, Environment: "production",
		RetentionDays: 14, EventSampleRate: 1, APISampleRate: 1, ErrorSampleRate: 1,
	}, "OpenRUM Console")
	if err != nil {
		return err
	}
	_, err = transaction.ExecContext(ctx, "INSERT INTO instance_console (organization_id,project_id,managed_origin) VALUES ($1,$2,NULLIF($3,''))", organizationID, project.ID, publicOrigin)
	return err
}

// ForUser returns the public browser key and whether this user may read the Project.
func (repository *InstanceConsoleRepository) ForUser(ctx context.Context, userID uuid.UUID) (InstanceConsole, error) {
	var console InstanceConsole
	err := repository.database.QueryRowContext(ctx, `
		SELECT c.organization_id, p.id, k.public_key, p.api_sample_rate, EXISTS (
			SELECT 1 FROM organization_members m WHERE m.organization_id=c.organization_id AND m.user_id=$1
		)
		FROM instance_console c
		JOIN projects p ON p.id=c.project_id AND p.organization_id=c.organization_id
		JOIN project_keys k ON k.project_id=p.id
		WHERE p.status='active' AND k.is_default AND k.revoked_at IS NULL AND k.public_key IS NOT NULL`,
		userID).Scan(&console.OrganizationID, &console.ProjectID, &console.PublicKey, &console.APISampleRate, &console.CanView)
	if errors.Is(err, sql.ErrNoRows) {
		return InstanceConsole{}, ErrNotFound
	}
	return console, err
}
