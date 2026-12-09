package auth

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"

	"openrum/internal/metadata"
)

func TestValidateBootstrapInput(t *testing.T) {
	input, err := validateBootstrapProfile(BootstrapInput{
		Email:       " OWNER@Example.COM ",
		DisplayName: " Owner ",
		Password:    "Twelve-chars!",
	})
	if err != nil {
		t.Fatal(err)
	}
	if input.Email != "owner@example.com" || input.DisplayName != "Owner" {
		t.Fatalf("normalized input = %+v", input)
	}
	_, err = NewBootstrapper(nil, "").Bootstrap(t.Context(), BootstrapInput{
		Email: "owner@example.com", DisplayName: "Owner", Password: "too-short",
	})
	var validationError *ValidationError
	if !errors.As(err, &validationError) || validationError.Field != "password" {
		t.Fatalf("validation error = %v", err)
	}
}

func TestConcurrentBootstrapCreatesExactlyOneOwner(t *testing.T) {
	dsn := os.Getenv("TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("TEST_POSTGRES_DSN is not set")
	}
	assertSafeTestDatabase(t, dsn)
	database, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = database.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if _, err := database.ExecContext(ctx, "TRUNCATE audit_logs, sessions, project_keys, projects, organization_members, organizations, users CASCADE"); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = database.ExecContext(context.WithoutCancel(ctx), "TRUNCATE audit_logs, sessions, project_keys, projects, organization_members, organizations, users CASCADE")
		_, _ = database.ExecContext(context.WithoutCancel(ctx), "DELETE FROM auth_providers WHERE id='ldap'")
	}()
	provider := Provider{ID: "ldap", Kind: "ldap", Label: "LDAP", IdentityScope: "bootstrap-test"}
	store := NewExternalStoreWithDeployment(database, nil, []Provider{provider})
	if err := store.SyncDeploymentProviders(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ResolveIdentity(ctx, provider, "first-visitor", "visitor@example.com", "Visitor", false); !errors.Is(err, metadata.ErrInstanceNotInitialized) {
		t.Fatalf("regular directory sign-in before initialization = %v", err)
	}
	registration := metadata.NewRegistrationRepository(database)
	if _, err := registration.Register(ctx, metadata.EmailRegistration{Email: "visitor@example.com"}); !errors.Is(err, metadata.ErrInstanceNotInitialized) {
		t.Fatalf("regular registration before initialization = %v", err)
	}

	bootstrapper := NewBootstrapper(database, "http://localhost:4173")
	bootstrapper.hashPassword = func(string) (string, error) { return "argon2id-test-hash", nil }
	input := BootstrapInput{
		Email:       "owner@example.com",
		DisplayName: "Owner",
		Password:    "A-production-password",
	}
	ldapInput := ProviderIdentity{Subject: "stable-directory-id", Email: "directory@example.com", Name: "Directory Owner"}

	const requests = 20
	start := make(chan struct{})
	var successes atomic.Int32
	var alreadyInitialized atomic.Int32
	var unexpected atomic.Int32
	var waitGroup sync.WaitGroup
	waitGroup.Add(requests)
	for i := range requests {
		go func() {
			defer waitGroup.Done()
			<-start
			var credentials SessionCredentials
			var bootstrapErr error
			if i%2 == 0 {
				_, credentials, bootstrapErr = bootstrapper.BootstrapWithSession(ctx, input, "127.0.0.1", "bootstrap-test")
			} else {
				_, credentials, bootstrapErr = bootstrapper.BootstrapLDAPWithSession(ctx, ldapInput, "127.0.0.1", "bootstrap-test")
			}
			switch {
			case bootstrapErr == nil:
				if credentials.Token == "" || credentials.CSRFToken == "" {
					unexpected.Add(1)
					return
				}
				successes.Add(1)
			case errors.Is(bootstrapErr, ErrAlreadyInitialized):
				alreadyInitialized.Add(1)
			default:
				unexpected.Add(1)
			}
		}()
	}
	close(start)
	waitGroup.Wait()

	if successes.Load() != 1 || alreadyInitialized.Load() != requests-1 || unexpected.Load() != 0 {
		t.Fatalf("success=%d already=%d unexpected=%d", successes.Load(), alreadyInitialized.Load(), unexpected.Load())
	}
	for table, want := range map[string]int{"users": 1, "organizations": 1, "organization_members": 1, "instance_members": 1, "audit_logs": 3, "sessions": 1, "instance_console": 1, "projects": 1, "project_keys": 1} {
		var count int
		if err := database.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != want {
			t.Fatalf("%s count = %d, want %d", table, count, want)
		}
	}
	var email, subject string
	var hasPassword, canReauthenticate bool
	err = database.QueryRowContext(ctx, `SELECT u.email, COALESCE(i.subject, ''), u.password_hash IS NOT NULL, COALESCE(i.can_reauthenticate, false)
		FROM users u LEFT JOIN auth_identities i ON i.user_id=u.id`).Scan(&email, &subject, &hasPassword, &canReauthenticate)
	if err != nil {
		t.Fatal(err)
	}
	if email == ldapInput.Email && (subject != ldapInput.Subject || hasPassword || !canReauthenticate) ||
		email == input.Email && (subject != "" || !hasPassword || canReauthenticate) {
		t.Fatalf("bootstrap identity = %q / %q, local=%t LDAP reauthentication=%t", email, subject, hasPassword, canReauthenticate)
	}
}

func assertSafeTestDatabase(t *testing.T, dsn string) {
	t.Helper()
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "localhost" {
		t.Fatalf("refusing destructive test against host %q", parsed.Hostname())
	}
	if !strings.HasSuffix(strings.Trim(parsed.Path, "/"), "_test") {
		t.Fatalf("refusing destructive test against database %q; name must end in _test", parsed.Path)
	}
}
