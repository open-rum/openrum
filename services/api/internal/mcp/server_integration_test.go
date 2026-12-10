//go:build integration

package mcp

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/query"
	"openrum/migrations"
)

func openIntegrationPostgres(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("TEST_POSTGRES_DSN is not set")
	}
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	databaseName := strings.TrimPrefix(parsed.Path, "/")
	if (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") ||
		!strings.HasSuffix(databaseName, "_test") || strings.Contains(databaseName, "/") {
		t.Fatalf("refusing destructive test against %s/%s", parsed.Hostname(), databaseName)
	}
	database, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = database.Close() })
	return database
}

// seedOrganization creates an Organization with one owner and one Project.
func seedOrganization(t *testing.T, database *sql.DB, ownerID uuid.UUID, name string) (uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	organizationID, projectID := uuid.New(), uuid.New()
	for _, statement := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO organizations (id,name,slug,created_by) VALUES ($1,$2,$3,$4)`, []any{organizationID, name, "mcp-" + organizationID.String(), ownerID}},
		{`INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'owner')`, []any{organizationID, ownerID}},
		{`INSERT INTO projects (id,organization_id,name,slug) VALUES ($1,$2,$3,$4)`, []any{projectID, organizationID, name + " web", "mcp-" + projectID.String()}},
	} {
		if _, err := database.ExecContext(ctx, statement.sql, statement.args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _, _ = database.ExecContext(ctx, "DELETE FROM organizations WHERE id=$1", organizationID) })
	return organizationID, projectID
}

func TestMCPEndpointWithPersonalAccessTokens(t *testing.T) {
	database := openIntegrationPostgres(t)
	ctx := context.Background()
	ownerID := uuid.New()
	if _, err := database.ExecContext(ctx, `INSERT INTO users (id,email,display_name,password_hash) VALUES ($1,$2,'MCP Owner','hash')`, ownerID, ownerID.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = database.ExecContext(ctx, "DELETE FROM users WHERE id=$1", ownerID) })
	organizationID, projectID := seedOrganization(t, database, ownerID, "Alpha")
	_, foreignProjectID := seedOrganization(t, database, ownerID, "Beta")

	tokens := metadata.NewAccessTokenRepository(database)
	credential, err := tokens.Create(ctx, ownerID, metadata.CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "MCP", Scopes: []metadata.AccessTokenScope{metadata.ScopeRead},
	})
	if err != nil {
		t.Fatal(err)
	}
	dependencies := Dependencies{
		Projects: metadata.NewProjectRepository(database), Environments: fakeEnvironments{}, Logger: zerolog.Nop(), Version: "test",
	}
	// With ClickHouse available, the resource tools run against the real rollups.
	if dsn := os.Getenv("TEST_CLICKHOUSE_DSN"); dsn != "" {
		clickHouse, err := migrate.OpenClickHouse(dsn)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = clickHouse.Close() })
		if err := migrate.ClickHouseUp(ctx, clickHouse, migrations.Files); err != nil {
			t.Fatal(err)
		}
		dependencies.Resources = query.NewResourceRepository(clickHouse)
	}
	server := NewServer(dependencies)
	httpServer := httptest.NewServer(httpx.RequireAccessToken(tokens, nil)(NewHandler(server)))
	t.Cleanup(httpServer.Close)

	connect := func(secret string) (*mcp.ClientSession, error) {
		client := mcp.NewClient(&mcp.Implementation{Name: "integration", Version: "1"}, nil)
		return client.Connect(ctx, &mcp.StreamableClientTransport{
			Endpoint: httpServer.URL, DisableStandaloneSSE: true, MaxRetries: -1,
			HTTPClient: &http.Client{Transport: bearer{secret: secret}},
		}, nil)
	}
	session, err := connect(credential.Secret)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = session.Close() }()
	tools, err := session.ListTools(ctx, nil)
	if err != nil || len(tools.Tools) != 17 {
		t.Fatalf("tools=%v err=%v", tools, err)
	}
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_projects"})
	if err != nil || result.IsError {
		t.Fatalf("list_projects=%+v err=%v", result, err)
	}
	var listed struct {
		Projects []projectSummary `json:"projects"`
	}
	if err := json.Unmarshal([]byte(result.Content[0].(*mcp.TextContent).Text), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Projects) != 1 || listed.Projects[0].ID != projectID.String() {
		t.Fatalf("projects=%+v", listed.Projects)
	}
	if dependencies.Resources != nil {
		for _, call := range []*mcp.CallToolParams{
			{Name: "list_slow_resources", Arguments: map[string]any{"project_id": projectID.String(), "country": "US"}},
			{Name: "list_failed_resources", Arguments: map[string]any{"project_id": projectID.String()}},
			{Name: "list_failed_resources", Arguments: map[string]any{"project_id": projectID.String(), "url": "https://cdn.example/a.js"}},
		} {
			result, err := session.CallTool(ctx, call)
			if err != nil || result.IsError {
				t.Fatalf("%s=%+v err=%v", call.Name, result, err)
			}
		}
	}
	// The owner reaches the other Organization in the Console, but this token does not.
	result, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "list_environments", Arguments: map[string]any{"project_id": foreignProjectID.String()}})
	if err != nil || !result.IsError {
		t.Fatalf("foreign project result=%+v err=%v", result, err)
	}

	if err := tokens.Revoke(ctx, ownerID, credential.Token.ID); err != nil {
		t.Fatal(err)
	}
	request, _ := http.NewRequestWithContext(ctx, http.MethodPost, httpServer.URL, strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	request.Header.Set("Authorization", "Bearer "+credential.Secret)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked token status=%d", response.StatusCode)
	}
	if _, err := connect(credential.Secret); err == nil {
		t.Fatal("a revoked token connected")
	}
}

type bearer struct{ secret string }

func (transport bearer) RoundTrip(request *http.Request) (*http.Response, error) {
	request = request.Clone(request.Context())
	request.Header.Set("Authorization", "Bearer "+transport.secret)
	return http.DefaultTransport.RoundTrip(request)
}
