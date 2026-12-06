package vpsgui

import (
	"context"
	"encoding/json"
	"time"
)

// SystemService covers telemetry, processes, services and packages.
type SystemService struct{ c *Client }

func (s *SystemService) Telemetry(ctx context.Context) (*Telemetry, error) {
	var r Telemetry
	return &r, s.c.get(ctx, "/system/telemetry", &r)
}

func (s *SystemService) Processes(ctx context.Context) ([]Process, error) {
	var r []Process
	return r, s.c.get(ctx, "/system/processes", &r)
}

// Services lists systemd services as the agent reports them.
func (s *SystemService) Services(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, s.c.get(ctx, "/system/services", &r)
}

// Packages lists installed packages as the agent reports them.
func (s *SystemService) Packages(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, s.c.get(ctx, "/system/packages", &r)
}

// DockerService covers containers and images.
type DockerService struct{ c *Client }

func (d *DockerService) Containers(ctx context.Context) ([]Container, error) {
	var r []Container
	return r, d.c.get(ctx, "/docker/containers", &r)
}

func (d *DockerService) Images(ctx context.Context) ([]Image, error) {
	var r []Image
	return r, d.c.get(ctx, "/docker/images", &r)
}

// ContainerAction is start, stop, restart or remove.
func (d *DockerService) ContainerAction(ctx context.Context, id, action string) (*CommandResult, error) {
	var r CommandResult
	return &r, d.c.post(ctx, "/docker/containers/action", map[string]any{"id": id, "action": action}, &r, 60*time.Second)
}

// RemoveImage is docker rmi. Without force, Docker refuses while a container still uses the image.
func (d *DockerService) RemoveImage(ctx context.Context, id string, force bool) (*CommandResult, error) {
	var r CommandResult
	return &r, d.c.post(ctx, "/docker/images/action", map[string]any{"id": id, "action": "remove", "force": force}, &r, 60*time.Second)
}

// FilesService covers the agent's file roots.
type FilesService struct{ c *Client }

func (f *FilesService) List(ctx context.Context, path string) ([]FileItem, error) {
	var r []FileItem
	return r, f.c.get(ctx, "/files?path="+q(path), &r)
}

func (f *FilesService) Read(ctx context.Context, path string) (*FileContent, error) {
	var r FileContent
	return &r, f.c.get(ctx, "/files/read?path="+q(path), &r)
}

func (f *FilesService) Write(ctx context.Context, path, content string) (*MutationResult, error) {
	var r MutationResult
	return &r, f.c.post(ctx, "/files/write", map[string]any{"path": path, "content": content}, &r, 0)
}

func (f *FilesService) Mkdir(ctx context.Context, path string) (*MutationResult, error) {
	var r MutationResult
	return &r, f.c.post(ctx, "/files/mkdir", map[string]any{"path": path}, &r, 0)
}

// Delete refuses a non-empty directory unless recursive is true.
func (f *FilesService) Delete(ctx context.Context, path string, recursive bool) (*MutationResult, error) {
	var r MutationResult
	return &r, f.c.post(ctx, "/files/delete", map[string]any{"path": path, "recursive": recursive}, &r, 0)
}

func (f *FilesService) Rename(ctx context.Context, from, to string) (*MutationResult, error) {
	var r MutationResult
	return &r, f.c.post(ctx, "/files/rename", map[string]any{"from": from, "to": to}, &r, 0)
}

// SecurityService covers the firewall, SSH keys, the audit log and the secret store.
type SecurityService struct{ c *Client }

func (s *SecurityService) FirewallRules(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, s.c.get(ctx, "/security/firewall", &r)
}

func (s *SecurityService) AuditLogs(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, s.c.get(ctx, "/security/audit-logs", &r)
}

// ListSecrets returns secret names and metadata, never values.
func (s *SecurityService) ListSecrets(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, s.c.get(ctx, "/security/secrets", &r)
}

// RevealSecret decrypts one secret.
func (s *SecurityService) RevealSecret(ctx context.Context, name string) (string, error) {
	var r struct {
		Value string `json:"value"`
	}
	return r.Value, s.c.post(ctx, "/security/secrets/reveal", map[string]any{"name": name}, &r, 0)
}

// TerminalService runs shell commands on the host.
type TerminalService struct{ c *Client }

// Exec runs a command as the agent's user. This is remote code execution by design, gated by the
// token; an agent started with AGENT_ENABLE_SHELL=0 answers 403.
func (t *TerminalService) Exec(ctx context.Context, command string) (*CommandResult, error) {
	var r CommandResult
	return &r, t.c.post(ctx, "/terminal/exec", map[string]any{"command": command}, &r, 20*time.Second)
}

// AccountsService creates dashboard accounts.
type AccountsService struct{ c *Client }

// Create needs the agent token itself. Role may be empty for the default (owner for the first
// account, admin after). 409 means the name is taken, 400 that it or the password breaks the rules.
func (a *AccountsService) Create(ctx context.Context, username, password, role string) (*Account, error) {
	body := map[string]any{"username": username, "password": password}
	if role != "" {
		body["role"] = role
	}
	var r struct {
		User Account `json:"user"`
	}
	return &r.User, a.c.post(ctx, "/auth/accounts", body, &r, 0)
}

// BackupsService covers backup archives.
type BackupsService struct{ c *Client }

func (b *BackupsService) List(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, b.c.get(ctx, "/backups", &r)
}

func (b *BackupsService) Create(ctx context.Context, sourcePath, label string) (*MutationResult, error) {
	var r MutationResult
	return &r, b.c.post(ctx, "/backups/create", map[string]any{"sourcePath": sourcePath, "label": label}, &r, 10*time.Minute)
}

// DeploymentsService covers git checkouts the agent found on the host.
type DeploymentsService struct{ c *Client }

func (d *DeploymentsService) List(ctx context.Context) (json.RawMessage, error) {
	var r json.RawMessage
	return r, d.c.get(ctx, "/deployments", &r)
}

// Pull fast-forwards a checkout.
func (d *DeploymentsService) Pull(ctx context.Context, path string) (*CommandResult, error) {
	var r CommandResult
	return &r, d.c.post(ctx, "/deployments/pull", map[string]any{"path": path}, &r, 2*time.Minute)
}
