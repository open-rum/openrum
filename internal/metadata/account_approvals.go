package metadata

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"
)

type PendingAccount struct {
	UserID      uuid.UUID
	Email       string
	DisplayName string
	AuthSource  string
	CreatedAt   time.Time
}

func (repository *InstanceMemberRepository) ListPendingAccounts(ctx context.Context) ([]PendingAccount, error) {
	rows, err := repository.database.QueryContext(ctx, `
		SELECT id, email, display_name, auth_source, created_at
		FROM users WHERE status='active' AND access_status='pending' AND auth_source <> 'local'
		ORDER BY created_at, id`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	accounts := make([]PendingAccount, 0)
	for rows.Next() {
		var account PendingAccount
		if err := rows.Scan(&account.UserID, &account.Email, &account.DisplayName, &account.AuthSource, &account.CreatedAt); err != nil {
			return nil, err
		}
		accounts = append(accounts, account)
	}
	return accounts, rows.Err()
}

// ApproveAccount grants instance access without deciding any organization join requests.
func (repository *InstanceMemberRepository) ApproveAccount(ctx context.Context, actorID, userID uuid.UUID) error {
	transaction, err := repository.database.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = transaction.Rollback() }()
	if err := lockInstanceMembership(ctx, transaction); err != nil {
		return err
	}
	if _, err := instanceRoleForUpdate(ctx, transaction, actorID); errors.Is(err, ErrNotFound) {
		return ErrForbidden
	} else if err != nil {
		return err
	}
	var accessStatus string
	err = transaction.QueryRowContext(ctx, `
		SELECT access_status FROM users
		WHERE id=$1 AND status='active' AND auth_source <> 'local'
		FOR NO KEY UPDATE`, userID).Scan(&accessStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	switch accessStatus {
	case "approved":
		return nil
	case "pending":
		var hasDefault bool
		if err := transaction.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM instance_console)").Scan(&hasDefault); err != nil {
			return err
		}
		if !hasDefault {
			return ErrDefaultOrganizationUnavailable
		}
		if err := approvePendingAccount(ctx, transaction, userID); err != nil {
			return err
		}
		return transaction.Commit()
	default:
		return ErrNotFound
	}
}

var ErrDefaultOrganizationUnavailable = errors.New("default organization is unavailable")
