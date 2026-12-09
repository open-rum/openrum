package auth

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestLDAPReauthenticationRejectsUnboundAccountsAndLimitsByAccount(t *testing.T) {
	manager := NewSessionManager(nil)
	manager.EnableReauthentication(&ExternalStore{}, newMemoryFailureLimiter(2, 10, time.Minute))
	principal := Principal{UserID: uuid.New()}
	input := ReauthenticationInput{LDAP: &LDAPCredentials{Username: "first", Password: "directory"}}
	for _, username := range []string{"first", "second"} {
		input.LDAP.Username = username
		if err := manager.ConfirmElevation(t.Context(), principal, input, "192.0.2.1"); !errors.Is(err, ErrInvalidCredentials) {
			t.Fatalf("unbound LDAP credentials: %v", err)
		}
	}
	if err := manager.ConfirmElevation(t.Context(), principal, input, "192.0.2.2"); !errors.Is(err, ErrReauthenticationRateLimited) {
		t.Fatalf("changing address and directory username bypassed account limit: %v", err)
	}
}

func TestReauthenticationRejectsMixedCredentials(t *testing.T) {
	input := ReauthenticationInput{
		CurrentPassword: "local",
		LDAP:            &LDAPCredentials{Username: "directory-user", Password: "directory"},
	}
	if input.HasCredentials() {
		t.Fatal("mixed local and LDAP credentials were accepted")
	}
}
