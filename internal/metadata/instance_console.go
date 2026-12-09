package metadata

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/google/uuid"
)

type InstanceConsole struct {
	OrganizationID uuid.UUID
	ProjectID      uuid.UUID
	PublicKey      string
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
	var exists bool
	if err := transaction.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM instance_console)").Scan(&exists); err != nil || exists {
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
		origins = []string{publicOrigin}
	}
	project, _, err := insertProject(ctx, transaction, ownerID, CreateProjectInput{
		OrganizationID: organizationID, Name: "OpenRUM Console", Slug: "openrum-console",
		Description: "我监控我自己",
		SDKPlatform: SDKPlatformReact, AllowedOrigins: origins, Environment: "production",
		RetentionDays: 14, EventSampleRate: 1, ErrorSampleRate: 1,
	}, "OpenRUM Console")
	if err != nil {
		return err
	}
	_, err = transaction.ExecContext(ctx, "INSERT INTO instance_console (organization_id,project_id) VALUES ($1,$2)", organizationID, project.ID)
	return err
}

// ForUser returns the public browser key and whether this user may read the Project.
func (repository *InstanceConsoleRepository) ForUser(ctx context.Context, userID uuid.UUID) (InstanceConsole, error) {
	var console InstanceConsole
	err := repository.database.QueryRowContext(ctx, `
		SELECT c.organization_id, p.id, k.public_key, EXISTS (
			SELECT 1 FROM organization_members m WHERE m.organization_id=c.organization_id AND m.user_id=$1
		)
		FROM instance_console c
		JOIN projects p ON p.id=c.project_id AND p.organization_id=c.organization_id
		JOIN project_keys k ON k.project_id=p.id
		WHERE p.status='active' AND k.is_default AND k.revoked_at IS NULL AND k.public_key IS NOT NULL`,
		userID).Scan(&console.OrganizationID, &console.ProjectID, &console.PublicKey, &console.CanView)
	if errors.Is(err, sql.ErrNoRows) {
		return InstanceConsole{}, ErrNotFound
	}
	return console, err
}
