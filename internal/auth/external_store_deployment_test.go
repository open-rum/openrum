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

func TestExternalStoreDeploymentWorkplaceProvidersLockedAndNoSecretLeak(t *testing.T) {
	providers := []Provider{
		{
			ID:       "feishu",
			Kind:     "feishu",
			Label:    "Lark",
			Settings: ProviderSettings{Region: "lark", ClientID: "cli_lark_1"},
			Secret:   "feishu-secret-value",
		},
		{
			ID:       "dingtalk",
			Kind:     "dingtalk",
			Label:    "DingTalk",
			Settings: ProviderSettings{ClientID: "ding_app_1"},
			Secret:   "dingtalk-secret-value",
		},
		{
			ID:       "wecom",
			Kind:     "wecom",
			Label:    "WeCom",
			Settings: ProviderSettings{CorpID: "ww_corp_1", AgentID: "1000002"},
			Secret:   "wecom-secret-value",
		},
	}
	for i := range providers {
		if err := ValidateProvider(&providers[i]); err != nil {
			t.Fatalf("ValidateProvider(%s) error = %v", providers[i].ID, err)
		}
	}

	store := NewExternalStoreWithDeployment(nil, nil, providers)
	ctx := context.Background()

	listed, err := store.ListProviders(ctx, true)
	if err != nil {
		t.Fatalf("ListProviders(true) error = %v", err)
	}
	if len(listed) != 3 {
		t.Fatalf("got %d providers, want 3", len(listed))
	}
	for _, p := range listed {
		if !p.Enabled || !p.Locked || p.Source != ProviderSourceDeployment {
			t.Errorf("provider %s not enabled+locked+deployment: %+v", p.ID, p)
		}
		if p.Secret != "" {
			t.Errorf("provider %s leaked secret in ListProviders", p.ID)
		}
		if err := store.SaveProvider(ctx, uuid.New(), p, "override-secret"); !errors.Is(err, ErrProviderLocked) {
			t.Errorf("SaveProvider(%s) = %v, want ErrProviderLocked", p.ID, err)
		}
		if err := store.DisableProvider(ctx, p.ID); !errors.Is(err, ErrProviderLocked) {
			t.Errorf("DisableProvider(%s) = %v, want ErrProviderLocked", p.ID, err)
		}
	}

	// Verify GetProvider retains the runtime secret and settings for OAuth flows.
	feishu, err := store.GetProvider(ctx, "feishu")
	if err != nil || feishu.Secret != "feishu-secret-value" || feishu.Settings.Region != "lark" {
		t.Fatalf("GetProvider(feishu) = %+v, err=%v", feishu, err)
	}
	dingtalk, err := store.GetProvider(ctx, "dingtalk")
	if err != nil || dingtalk.Secret != "dingtalk-secret-value" || dingtalk.Settings.ClientID != "ding_app_1" {
		t.Fatalf("GetProvider(dingtalk) = %+v, err=%v", dingtalk, err)
	}
	wecom, err := store.GetProvider(ctx, "wecom")
	if err != nil || wecom.Secret != "wecom-secret-value" || wecom.Settings.CorpID != "ww_corp_1" || wecom.Settings.AgentID != "1000002" {
		t.Fatalf("GetProvider(wecom) = %+v, err=%v", wecom, err)
	}
}
