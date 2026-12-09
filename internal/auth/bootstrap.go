package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

var (
	ErrAlreadyInitialized = errors.New("instance is already initialized")
)

type ValidationError struct {
	Field string
}

func (validationError *ValidationError) Error() string {
	return fmt.Sprintf("invalid %s", validationError.Field)
}

type BootstrapInput struct {
	Email       string
	DisplayName string
	Password    string
}

type BootstrapResult struct {
	UserID         uuid.UUID
	OrganizationID uuid.UUID
}

type passwordHasher func(string) (string, error)

type Bootstrapper struct {
	database     *sql.DB
	hashPassword passwordHasher
	publicOrigin string
}

func NewBootstrapper(database *sql.DB, publicOrigin string) *Bootstrapper {
	return &Bootstrapper{
		database:     database,
		hashPassword: HashPassword,
		publicOrigin: publicOrigin,
	}
}

func (bootstrapper *Bootstrapper) Status(ctx context.Context) (bool, error) {
	return metadata.InstanceInitialized(ctx, bootstrapper.database)
}

func (bootstrapper *Bootstrapper) Bootstrap(ctx context.Context, input BootstrapInput) (BootstrapResult, error) {
	result, _, err := bootstrapper.bootstrap(ctx, input, "", "", "", false)
	return result, err
}

func (bootstrapper *Bootstrapper) BootstrapWithSession(ctx context.Context, input BootstrapInput, ipAddress, userAgent string) (BootstrapResult, SessionCredentials, error) {
	return bootstrapper.bootstrap(ctx, input, "", ipAddress, userAgent, true)
}

func (bootstrapper *Bootstrapper) BootstrapLDAPWithSession(ctx context.Context, identity ProviderIdentity, ipAddress, userAgent string) (BootstrapResult, SessionCredentials, error) {
	if identity.Subject == "" || len(identity.Subject) > 512 {
		return BootstrapResult{}, SessionCredentials{}, ErrInvalidCredentials
	}
	name := strings.TrimSpace(identity.Name)
	if name == "" {
		name = strings.TrimSpace(identity.Email)
	}
	if runes := []rune(name); len(runes) > 120 {
		name = string(runes[:120])
	}
	return bootstrapper.bootstrap(ctx, BootstrapInput{
		Email: identity.Email, DisplayName: name,
	}, identity.Subject, ipAddress, userAgent, true)
}

func (bootstrapper *Bootstrapper) bootstrap(ctx context.Context, input BootstrapInput, ldapSubject, ipAddress, userAgent string, createSession bool) (BootstrapResult, SessionCredentials, error) {
	input, err := validateBootstrapProfile(input)
	if err != nil {
		return BootstrapResult{}, SessionCredentials{}, err
	}
	var passwordHash *string
	if ldapSubject == "" {
		if err := ValidatePassword(input.Password); err != nil {
			return BootstrapResult{}, SessionCredentials{}, err
		}
	}

	transaction, err := bootstrapper.database.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BootstrapResult{}, SessionCredentials{}, err
	}
	defer func() { _ = transaction.Rollback() }()
	if err := metadata.LockInstanceInitialization(ctx, transaction); err != nil {
		return BootstrapResult{}, SessionCredentials{}, err
	}
	initialized, err := metadata.InstanceInitialized(ctx, transaction)
	if err != nil {
		return BootstrapResult{}, SessionCredentials{}, err
	}
	if initialized {
		return BootstrapResult{}, SessionCredentials{}, ErrAlreadyInitialized
	}

	result := BootstrapResult{UserID: uuid.New()}
	authSource := "local"
	if ldapSubject != "" {
		authSource = "ldap"
	} else {
		hash, err := bootstrapper.hashPassword(input.Password)
		if err != nil {
			return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("hash bootstrap password: %w", err)
		}
		passwordHash = &hash
	}
	if _, err := transaction.ExecContext(ctx,
		"INSERT INTO users (id, email, display_name, password_hash, auth_source) VALUES ($1, $2, $3, $4, $5)",
		result.UserID, input.Email, input.DisplayName, passwordHash, authSource); err != nil {
		return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("create bootstrap user: %w", err)
	}
	source := `{"source":"bootstrap"}`
	if ldapSubject != "" {
		if _, err := transaction.ExecContext(ctx,
			"INSERT INTO auth_identities (user_id, provider_id, subject, can_reauthenticate) VALUES ($1, 'ldap', $2, true)", result.UserID, ldapSubject); err != nil {
			return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("link bootstrap LDAP identity: %w", err)
		}
		source = `{"source":"ldap_bootstrap"}`
	}
	result.OrganizationID, err = metadata.CreateDefaultOrganization(ctx, transaction, result.UserID)
	if err != nil {
		return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("create bootstrap organization: %w", err)
	}
	if _, err := transaction.ExecContext(ctx,
		"INSERT INTO instance_members (user_id, role, created_by) VALUES ($1, 'instance_owner', $1)",
		result.UserID); err != nil {
		return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("create bootstrap instance owner: %w", err)
	}
	if _, err := transaction.ExecContext(ctx,
		"INSERT INTO audit_logs (organization_id, actor_user_id, action, resource_type, resource_id, metadata) VALUES ($1, $2, 'instance.bootstrapped', 'organization', $1, $3)",
		result.OrganizationID, result.UserID, source); err != nil {
		return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("record bootstrap audit log: %w", err)
	}
	if err := metadata.InitializeInstanceConsole(ctx, transaction, result.OrganizationID, result.UserID, bootstrapper.publicOrigin); err != nil {
		return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("initialize Console Project: %w", err)
	}
	var credentials SessionCredentials
	if createSession {
		now := time.Now()
		var tokenHash [32]byte
		credentials, tokenHash, err = newSessionCredentials(now)
		if err != nil {
			return BootstrapResult{}, SessionCredentials{}, err
		}
		if _, err := transaction.ExecContext(ctx,
			`INSERT INTO sessions (id, user_id, token_hash, ip_hash, user_agent, expires_at, idle_expires_at, created_at, last_seen_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
			uuid.New(), result.UserID, tokenHash[:], hashOptional(ipAddress), truncateRunes(userAgent, 512),
			credentials.ExpiresAt, now.Add(SessionIdleTTL), now); err != nil {
			return BootstrapResult{}, SessionCredentials{}, fmt.Errorf("create bootstrap session: %w", err)
		}
	}
	if err := transaction.Commit(); err != nil {
		return BootstrapResult{}, SessionCredentials{}, err
	}
	return result, credentials, nil
}

func validateBootstrapProfile(input BootstrapInput) (BootstrapInput, error) {
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	input.DisplayName = strings.TrimSpace(input.DisplayName)
	parsedEmail, err := mail.ParseAddress(input.Email)
	if err != nil || parsedEmail.Address != input.Email || len(input.Email) > 320 {
		return BootstrapInput{}, &ValidationError{Field: "email"}
	}
	if count := utf8.RuneCountInString(input.DisplayName); count < 1 || count > 120 {
		return BootstrapInput{}, &ValidationError{Field: "displayName"}
	}
	return input, nil
}
