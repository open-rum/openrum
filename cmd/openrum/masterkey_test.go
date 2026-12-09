package main

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"openrum/internal/devstack"
)

const exampleEnvironment = "# Local stack\nCONSOLE_PORT=4173\n\n# Managed secrets\nOPENRUM_ALLOW_MANAGED_SECRETS=\nOPENRUM_MASTER_KEY=\nOPENRUM_MASTER_KEY_ID=v1\n"

func repository(t *testing.T, environment *string, mode os.FileMode) string {
	t.Helper()
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "deploy", "compose"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, devstack.EnvironmentExample), []byte(exampleEnvironment), 0o644); err != nil {
		t.Fatal(err)
	}
	if environment != nil {
		path := filepath.Join(root, devstack.EnvironmentFile)
		if err := os.WriteFile(path, []byte(*environment), mode); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func noEnvironment(string) (string, bool) { return "", false }

func environmentOf(values map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) {
		value, found := values[name]
		return value, found
	}
}

func fixedRandom() *bytes.Reader { return bytes.NewReader(bytes.Repeat([]byte{7}, 64)) }

var fixedKey = base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 32))

func readEnvironment(t *testing.T, root string) string {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(root, devstack.EnvironmentFile))
	if err != nil {
		t.Fatal(err)
	}
	return string(content)
}

func TestEnsureMasterKeyCreatesTheFileFromTheExample(t *testing.T) {
	root := repository(t, nil, 0)
	generated, err := ensureMasterKey(root, noEnvironment, fixedRandom())
	if err != nil || !generated {
		t.Fatalf("generated=%v err=%v", generated, err)
	}
	want := strings.Replace(exampleEnvironment, "OPENRUM_MASTER_KEY=\n", "OPENRUM_MASTER_KEY="+fixedKey+"\n", 1)
	if got := readEnvironment(t, root); got != want {
		t.Fatalf("environment file:\n%s\nwant:\n%s", got, want)
	}
	info, err := os.Stat(filepath.Join(root, devstack.EnvironmentFile))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("mode=%v err=%v, want 0600", info.Mode().Perm(), err)
	}
	material, err := base64.StdEncoding.DecodeString(fixedKey)
	if err != nil || len(material) != 32 {
		t.Fatalf("key decodes to %d bytes, err=%v", len(material), err)
	}
}

func TestEnsureMasterKeyFillsAnEmptyKeyAndKeepsEverythingElse(t *testing.T) {
	existing := "# mine\r\nPOSTGRES_PORT=6543\r\nexport OPENRUM_MASTER_KEY=\"\"\r\nSMTP_HOST=mail.local\r\n"
	root := repository(t, &existing, 0o640)
	generated, err := ensureMasterKey(root, noEnvironment, fixedRandom())
	if err != nil || !generated {
		t.Fatalf("generated=%v err=%v", generated, err)
	}
	want := "# mine\r\nPOSTGRES_PORT=6543\r\nOPENRUM_MASTER_KEY=" + fixedKey + "\r\nSMTP_HOST=mail.local\r\n"
	if got := readEnvironment(t, root); got != want {
		t.Fatalf("environment file:\n%q\nwant:\n%q", got, want)
	}
	info, err := os.Stat(filepath.Join(root, devstack.EnvironmentFile))
	if err != nil || info.Mode().Perm() != 0o640 {
		t.Fatalf("mode=%v err=%v, want 0640 kept", info.Mode().Perm(), err)
	}
}

func TestEnsureMasterKeyAppendsAMissingKey(t *testing.T) {
	existing := "POSTGRES_PORT=6543"
	root := repository(t, &existing, 0o644)
	if _, err := ensureMasterKey(root, noEnvironment, fixedRandom()); err != nil {
		t.Fatal(err)
	}
	if got, want := readEnvironment(t, root), "POSTGRES_PORT=6543\nOPENRUM_MASTER_KEY="+fixedKey+"\n"; got != want {
		t.Fatalf("environment file %q, want %q", got, want)
	}
}

func TestEnsureMasterKeyLeavesTheFileAlone(t *testing.T) {
	cases := map[string]struct {
		file        string
		environment map[string]string
	}{
		"key already set": {
			file: "OPENRUM_MASTER_KEY=existing\n",
		},
		"last assignment wins": {
			file: "OPENRUM_MASTER_KEY=\nOPENRUM_MASTER_KEY=existing\n",
		},
		"key from the process": {
			file:        "OPENRUM_MASTER_KEY=\n",
			environment: map[string]string{"OPENRUM_MASTER_KEY": "from-shell"},
		},
		"managed secrets off in the file": {
			file: "OPENRUM_ALLOW_MANAGED_SECRETS=false\nOPENRUM_MASTER_KEY=\n",
		},
		"managed secrets off in the process": {
			file:        "OPENRUM_MASTER_KEY=\n",
			environment: map[string]string{"OPENRUM_ALLOW_MANAGED_SECRETS": "false"},
		},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			root := repository(t, &test.file, 0o644)
			generated, err := ensureMasterKey(root, environmentOf(test.environment), fixedRandom())
			if err != nil || generated {
				t.Fatalf("generated=%v err=%v", generated, err)
			}
			if got := readEnvironment(t, root); got != test.file {
				t.Fatalf("environment file changed to %q", got)
			}
		})
	}
}

func TestEnsureMasterKeyHonoursAnExplicitTrue(t *testing.T) {
	existing := "OPENRUM_ALLOW_MANAGED_SECRETS=true\nOPENRUM_MASTER_KEY=\n"
	root := repository(t, &existing, 0o644)
	generated, err := ensureMasterKey(root, noEnvironment, fixedRandom())
	if err != nil || !generated {
		t.Fatalf("generated=%v err=%v", generated, err)
	}
}

func TestEnsureMasterKeyReportsARandomSourceFailure(t *testing.T) {
	existing := "OPENRUM_MASTER_KEY=\n"
	root := repository(t, &existing, 0o644)
	if _, err := ensureMasterKey(root, noEnvironment, bytes.NewReader(nil)); err == nil {
		t.Fatal("expected an error from an empty random source")
	}
	if got := readEnvironment(t, root); got != existing {
		t.Fatalf("environment file changed to %q", got)
	}
}
