package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"openrum/internal/devstack"
)

const (
	masterKeyName       = "OPENRUM_MASTER_KEY"
	managedSecretsName  = "OPENRUM_ALLOW_MANAGED_SECRETS"
	masterKeyByteLength = 32
)

// ensureMasterKey makes the local stack able to keep console-managed secrets
// (notification channels, object storage, SMTP, sign-in providers). It creates
// deploy/compose/.env from the example when there is none and, when that file
// leaves OPENRUM_MASTER_KEY unset or empty, writes a fresh random key into it.
// A key already in the file or in the process environment is never replaced,
// and OPENRUM_ALLOW_MANAGED_SECRETS=false turns the whole step off. It reports
// whether it wrote a key.
func ensureMasterKey(root string, lookup func(string) (string, bool), random io.Reader) (bool, error) {
	path := filepath.Join(root, devstack.EnvironmentFile)
	if err := createEnvironmentFile(path, filepath.Join(root, devstack.EnvironmentExample)); err != nil {
		return false, err
	}
	if value, found := lookup(masterKeyName); found && strings.TrimSpace(value) != "" {
		return false, nil
	}
	info, err := os.Stat(path)
	if err != nil {
		return false, fmt.Errorf("read compose environment: %w", err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return false, fmt.Errorf("read compose environment: %w", err)
	}
	allow, found := lookup(managedSecretsName)
	if !found || strings.TrimSpace(allow) == "" {
		allow, _ = lastAssignment(content, managedSecretsName)
	}
	if allow = strings.TrimSpace(allow); allow != "" {
		if allowed, err := strconv.ParseBool(allow); err == nil && !allowed {
			return false, nil
		}
	}
	if existing, _ := lastAssignment(content, masterKeyName); existing != "" {
		return false, nil
	}
	material := make([]byte, masterKeyByteLength)
	if _, err := io.ReadFull(random, material); err != nil {
		return false, fmt.Errorf("generate %s: %w", masterKeyName, err)
	}
	updated := setAssignment(content, masterKeyName, base64.StdEncoding.EncodeToString(material))
	if err := replaceFile(path, updated, info.Mode().Perm()); err != nil {
		return false, fmt.Errorf("write %s: %w", path, err)
	}
	return true, nil
}

// createEnvironmentFile copies the example into place when the file is absent.
// The copy is private to the owner because it is about to hold a secret.
func createEnvironmentFile(path, example string) error {
	if _, err := os.Stat(path); err == nil {
		return nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("read compose environment: %w", err)
	}
	content, err := os.ReadFile(example)
	if err != nil {
		return fmt.Errorf("read %s: %w", example, err)
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create %s: %w", path, err)
	}
	if _, err := file.Write(content); err != nil {
		_ = file.Close()
		return fmt.Errorf("create %s: %w", path, err)
	}
	return file.Close()
}

// assignmentName returns the variable a KEY=value line assigns, the same way
// devstack reads the file: blank lines and comments assign nothing and an
// `export ` prefix is ignored.
func assignmentName(line string) (name, value string, ok bool) {
	text := strings.TrimSpace(line)
	if text == "" || strings.HasPrefix(text, "#") {
		return "", "", false
	}
	text = strings.TrimPrefix(text, "export ")
	name, value, ok = strings.Cut(text, "=")
	return strings.TrimSpace(name), strings.TrimSpace(value), ok
}

// lastAssignment answers with the value the file gives name; like Compose, the
// last assignment wins.
func lastAssignment(content []byte, name string) (string, bool) {
	value, found := "", false
	for _, line := range strings.Split(string(content), "\n") {
		if assigned, raw, ok := assignmentName(strings.TrimSuffix(line, "\r")); ok && assigned == name {
			value, found = strings.TrimSpace(unquote(raw)), true
		}
	}
	return value, found
}

// setAssignment rewrites the last assignment of name, or appends one, leaving
// every other line exactly as it was.
func setAssignment(content []byte, name, value string) []byte {
	lines := strings.Split(string(content), "\n")
	last := -1
	for index, line := range lines {
		if assigned, _, ok := assignmentName(strings.TrimSuffix(line, "\r")); ok && assigned == name {
			last = index
		}
	}
	if last >= 0 {
		ending := ""
		if strings.HasSuffix(lines[last], "\r") {
			ending = "\r"
		}
		lines[last] = name + "=" + value + ending
		return []byte(strings.Join(lines, "\n"))
	}
	var buffer bytes.Buffer
	buffer.Write(content)
	if len(content) > 0 && !bytes.HasSuffix(content, []byte("\n")) {
		buffer.WriteByte('\n')
	}
	buffer.WriteString(name + "=" + value + "\n")
	return buffer.Bytes()
}

func unquote(value string) string {
	if len(value) >= 2 {
		first, last := value[0], value[len(value)-1]
		if first == last && (first == '"' || first == '\'') {
			return value[1 : len(value)-1]
		}
	}
	return value
}

// replaceFile swaps in the new content atomically and keeps the file's mode.
func replaceFile(path string, content []byte, mode fs.FileMode) error {
	temporary, err := os.CreateTemp(filepath.Dir(path), ".env-*")
	if err != nil {
		return err
	}
	name := temporary.Name()
	defer func() { _ = os.Remove(name) }()
	if _, err := temporary.Write(content); err != nil {
		_ = temporary.Close()
		return err
	}
	if err := temporary.Chmod(mode); err != nil {
		_ = temporary.Close()
		return err
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}
