package metadata

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	DirectoryDefaultLimit = 50
	DirectoryMaxLimit     = 100
)

// DirectoryQuery pages a read-only Instance directory listing. Search matches by substring,
// case-insensitively.
type DirectoryQuery struct {
	Search string
	Limit  int
	Offset int
}

func (query DirectoryQuery) normalized() DirectoryQuery {
	query.Search = strings.TrimSpace(query.Search)
	if query.Limit <= 0 {
		query.Limit = DirectoryDefaultLimit
	}
	if query.Limit > DirectoryMaxLimit {
		query.Limit = DirectoryMaxLimit
	}
	if query.Offset < 0 {
		query.Offset = 0
	}
	return query
}

// DirectoryUser is a user as Instance administrators see it. It never carries credentials.
type DirectoryUser struct {
	ID                uuid.UUID
	Email             string
	DisplayName       string
	Status            UserStatus
	AccessStatus      string
	InstanceRole      InstanceRole
	OrganizationCount int
	CreatedAt         time.Time
}

type DirectoryUserPage struct {
	Total int
	Items []DirectoryUser
}

type DirectoryProject struct {
	ID          uuid.UUID
	Name        string
	Slug        string
	Status      ProjectStatus
	Description string
	CreatedAt   time.Time
}

type DirectoryOrganization struct {
	ID           uuid.UUID
	Name         string
	Slug         string
	IsDefault    bool
	MemberCount  int
	ProjectCount int
	CreatedAt    time.Time
	Projects     []DirectoryProject
}

type DirectoryOrganizationPage struct {
	Total int
	Items []DirectoryOrganization
}

// InstanceDirectoryRepository lists every user, Organization and Project of the Instance.
// Callers check the Instance role first; the repository applies no access filter.
type InstanceDirectoryRepository struct {
	database *sql.DB
}

func NewInstanceDirectoryRepository(database *sql.DB) *InstanceDirectoryRepository {
	return &InstanceDirectoryRepository{database: database}
}

const directoryUserFilter = `($1='' OR users.email ILIKE '%' || $1 || '%' ESCAPE '\'
	OR users.display_name ILIKE '%' || $1 || '%' ESCAPE '\')`

func (repository *InstanceDirectoryRepository) ListUsers(ctx context.Context, query DirectoryQuery) (DirectoryUserPage, error) {
	query = query.normalized()
	search := escapeLike(query.Search)
	page := DirectoryUserPage{Items: make([]DirectoryUser, 0)}
	if err := repository.database.QueryRowContext(ctx,
		"SELECT count(*) FROM users WHERE "+directoryUserFilter, search).Scan(&page.Total); err != nil {
		return DirectoryUserPage{}, err
	}
	rows, err := repository.database.QueryContext(ctx, `
		SELECT users.id, users.email, users.display_name, users.status, users.access_status,
		       COALESCE(instance_members.role, ''),
		       (SELECT count(*) FROM organization_members WHERE organization_members.user_id=users.id),
		       users.created_at
		FROM users
		LEFT JOIN instance_members ON instance_members.user_id=users.id
		WHERE `+directoryUserFilter+`
		ORDER BY users.created_at DESC, users.id
		LIMIT $2 OFFSET $3`, search, query.Limit, query.Offset)
	if err != nil {
		return DirectoryUserPage{}, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var user DirectoryUser
		if err := rows.Scan(&user.ID, &user.Email, &user.DisplayName, &user.Status, &user.AccessStatus,
			&user.InstanceRole, &user.OrganizationCount, &user.CreatedAt); err != nil {
			return DirectoryUserPage{}, err
		}
		page.Items = append(page.Items, user)
	}
	return page, rows.Err()
}

const directoryOrganizationFilter = `($1='' OR organizations.name ILIKE '%' || $1 || '%' ESCAPE '\'
	OR organizations.slug ILIKE '%' || $1 || '%' ESCAPE '\'
	OR EXISTS (SELECT 1 FROM projects matched WHERE matched.organization_id=organizations.id
		AND (matched.name ILIKE '%' || $1 || '%' ESCAPE '\' OR matched.slug ILIKE '%' || $1 || '%' ESCAPE '\')))`

// ListOrganizations returns one page of Organizations, the default Organization first, each
// with all of its Projects. It runs a fixed number of queries whatever the page size.
func (repository *InstanceDirectoryRepository) ListOrganizations(ctx context.Context, query DirectoryQuery) (DirectoryOrganizationPage, error) {
	query = query.normalized()
	search := escapeLike(query.Search)
	page := DirectoryOrganizationPage{Items: make([]DirectoryOrganization, 0)}
	if err := repository.database.QueryRowContext(ctx,
		"SELECT count(*) FROM organizations WHERE "+directoryOrganizationFilter, search).Scan(&page.Total); err != nil {
		return DirectoryOrganizationPage{}, err
	}
	rows, err := repository.database.QueryContext(ctx, `
		SELECT organizations.id, organizations.name, organizations.slug,
		       EXISTS (SELECT 1 FROM instance_console c WHERE c.organization_id=organizations.id) AS is_default,
		       (SELECT count(*) FROM organization_members m WHERE m.organization_id=organizations.id),
		       (SELECT count(*) FROM projects p WHERE p.organization_id=organizations.id),
		       organizations.created_at
		FROM organizations
		WHERE `+directoryOrganizationFilter+`
		ORDER BY is_default DESC, organizations.created_at, organizations.id
		LIMIT $2 OFFSET $3`, search, query.Limit, query.Offset)
	if err != nil {
		return DirectoryOrganizationPage{}, err
	}
	defer func() { _ = rows.Close() }()
	ids := make([]uuid.UUID, 0)
	index := make(map[uuid.UUID]int)
	for rows.Next() {
		organization := DirectoryOrganization{Projects: make([]DirectoryProject, 0)}
		if err := rows.Scan(&organization.ID, &organization.Name, &organization.Slug, &organization.IsDefault,
			&organization.MemberCount, &organization.ProjectCount, &organization.CreatedAt); err != nil {
			return DirectoryOrganizationPage{}, err
		}
		index[organization.ID] = len(page.Items)
		ids = append(ids, organization.ID)
		page.Items = append(page.Items, organization)
	}
	if err := rows.Err(); err != nil {
		return DirectoryOrganizationPage{}, err
	}
	_ = rows.Close()
	if len(ids) == 0 {
		return page, nil
	}
	projectRows, err := repository.database.QueryContext(ctx, `
		SELECT organization_id, id, name, slug, status, description, created_at
		FROM projects WHERE organization_id=ANY($1)
		ORDER BY created_at, id`, ids)
	if err != nil {
		return DirectoryOrganizationPage{}, err
	}
	defer func() { _ = projectRows.Close() }()
	for projectRows.Next() {
		var organizationID uuid.UUID
		var project DirectoryProject
		if err := projectRows.Scan(&organizationID, &project.ID, &project.Name, &project.Slug, &project.Status,
			&project.Description, &project.CreatedAt); err != nil {
			return DirectoryOrganizationPage{}, err
		}
		position := index[organizationID]
		page.Items[position].Projects = append(page.Items[position].Projects, project)
	}
	return page, projectRows.Err()
}
