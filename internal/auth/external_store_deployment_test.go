package auth

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestExternalStoreDeploymentProvidersWorkWithoutKeyringAndAreLocked(t *testing.T) {
	p := Provider{
		ID:       "google",
		Kind:     "google",
		Label:    "Google",
		Settings: ProviderSettings{ClientID: "cid"},
		Secret:   "super-secret",
	}
	if err := ValidateProvider(&p); err != nil {
		t.Fatal(err)
	}
	store := NewExternalStoreWithDeployment(nil, nil, []Provider{p})
	if store.ManagedSecretsAvailable() {
		t.Fatal("expected ManagedSecretsAvailable() == false without keyring")
	}

	ctx := context.Background()
	listed, err := store.ListProviders(ctx, true)
	if err != nil {
		t.Fatalf("ListProviders(true) error = %v", err)
	}
	if len(listed) != 1 || listed[0].ID != "google" || !listed[0].Locked || listed[0].Source != ProviderSourceDeployment {
		t.Fatalf("unexpected listed providers: %+v", listed)
	}
	if listed[0].Secret != "" {
		t.Fatal("ListProviders leaked deployment secret")
	}

	got, err := store.GetProvider(ctx, "google")
	if err != nil {
		t.Fatalf("GetProvider() error = %v", err)
	}
	if got.Secret != "super-secret" || !got.Locked || got.Source != ProviderSourceDeployment {
		t.Fatalf("unexpected GetProvider result: %+v", got)
	}

	if err := store.SaveProvider(ctx, uuid.New(), p, "new-secret"); !errors.Is(err, ErrProviderLocked) {
		t.Fatalf("SaveProvider() error = %v, want ErrProviderLocked", err)
	}
	if err := store.DisableProvider(ctx, "google"); !errors.Is(err, ErrProviderLocked) {
		t.Fatalf("DisableProvider() error = %v, want ErrProviderLocked", err)
	}
}
