package apicmd

import (
	"testing"
	"time"
)

// The split API must accept the same slow Source Map uploads as the
// all-in-one server; Kubernetes ingresses stream bodies straight to it.
func TestAPIServerAllowsLargeUploads(t *testing.T) {
	if serverOptions.ReadTimeout < 120*time.Second || serverOptions.WriteTimeout < 120*time.Second {
		t.Fatalf("API server timeouts = %s/%s, want at least 120s/120s", serverOptions.ReadTimeout, serverOptions.WriteTimeout)
	}
}
