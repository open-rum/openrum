package auth

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

var ErrReauthenticationRateLimited = errors.New("too many reauthentication attempts")

type LDAPCredentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type ReauthenticationInput struct {
	CurrentPassword string           `json:"currentPassword"`
	LDAP            *LDAPCredentials `json:"ldap"`
}

func (input ReauthenticationInput) HasCredentials() bool {
	if input.LDAP != nil {
		return input.CurrentPassword == "" && strings.TrimSpace(input.LDAP.Username) != "" && input.LDAP.Password != ""
	}
	return input.CurrentPassword != ""
}

func (manager *SessionManager) EnableReauthentication(store *ExternalStore, limiter FailureLimiter) {
	manager.external = store
	manager.elevationLimiter = limiter
}

func (manager *SessionManager) ConfirmElevation(ctx context.Context, principal Principal, input ReauthenticationInput, ip string) error {
	account := "reauth:" + principal.UserID.String()
	limiter := manager.elevationLimiter
	if limiter != nil && !limiter.Allow(ctx, ip, account) {
		return ErrReauthenticationRateLimited
	}
	var err error
	switch {
	case !input.HasCredentials():
		err = ErrInvalidCredentials
	case input.LDAP != nil:
		err = manager.elevateLDAP(ctx, principal, *input.LDAP)
	default:
		if err = manager.Reauthenticate(ctx, principal.UserID, input.CurrentPassword); err == nil {
			err = manager.recordElevation(ctx, manager.database, principal)
		}
	}
	if limiter != nil {
		if errors.Is(err, ErrInvalidCredentials) || errors.Is(err, ErrProviderUnavailable) {
			limiter.Failed(ctx, ip, account)
		} else if err == nil {
			limiter.Succeeded(ctx, account)
		}
	}
	return err
}

func (manager *SessionManager) elevateLDAP(ctx context.Context, principal Principal, input LDAPCredentials) error {
	if manager.external == nil || !principal.LDAPReauthentication {
		return ErrInvalidCredentials
	}
	var providerID, subject string
	err := manager.database.QueryRowContext(ctx, `SELECT provider_id, subject FROM auth_identities
		WHERE user_id=$1 AND can_reauthenticate`, principal.UserID).Scan(&providerID, &subject)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrInvalidCredentials
	}
	if err != nil {
		return err
	}
	provider, err := manager.external.GetProvider(ctx, providerID)
	if err != nil || provider.Kind != "ldap" {
		return ErrProviderUnavailable
	}
	identity, err := AuthenticateLDAP(provider, input.Username, input.Password)
	if err != nil {
		if errors.Is(err, ErrInvalidCredentials) {
			return ErrInvalidCredentials
		}
		return ErrProviderUnavailable
	}
	if identity.Subject != subject {
		return ErrInvalidCredentials
	}

	// Recheck the exact binding and enabled provider after the network exchange.
	// A concurrent unlink or provider change must not elevate this session.
	tx, err := manager.database.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var found bool
	err = tx.QueryRowContext(ctx, `SELECT true FROM auth_identities i JOIN auth_providers p ON p.id=i.provider_id
		WHERE i.user_id=$1 AND i.provider_id=$2 AND i.subject=$3 AND i.can_reauthenticate
		  AND p.enabled AND p.kind='ldap' AND p.identity_scope=$4 AND p.version=$5 FOR SHARE OF i,p`,
		principal.UserID, providerID, subject, provider.IdentityScope, provider.Version).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrProviderUnavailable
	}
	if err != nil {
		return err
	}
	if err := manager.recordElevation(ctx, tx, principal); err != nil {
		return err
	}
	return tx.Commit()
}

func (manager *SessionManager) recordElevation(ctx context.Context, db sqlExecer, principal Principal) error {
	result, err := db.ExecContext(ctx, `UPDATE sessions SET elevated_at=$1 WHERE id=$2 AND user_id=$3 AND revoked_at IS NULL
		AND expires_at > now() AND idle_expires_at > now()`, manager.now().UTC(), principal.SessionID, principal.UserID)
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows != 1 {
		return ErrUnauthenticated
	}
	return nil
}
