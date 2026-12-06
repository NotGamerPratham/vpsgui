// Package vpsgui is the Go client for the VPSGUI agent API.
//
// Every endpoint except Health needs the agent token, which is root-equivalent on the host: treat it
// like a root password and never commit it.
//
//	c, err := vpsgui.New("https://vps.example.com/api/v1", os.Getenv("VPSGUI_AGENT_TOKEN"))
//	if err != nil { ... }
//	t, err := c.System.Telemetry(ctx)
package vpsgui

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Error is a failed call: the agent's message, the HTTP status (0 for a network failure or
// timeout) and the endpoint that was called.
type Error struct {
	Message  string
	Status   int
	Endpoint string
}

func (e *Error) Error() string {
	if e.Status == 0 {
		return fmt.Sprintf("vpsgui %s: %s", e.Endpoint, e.Message)
	}
	return fmt.Sprintf("vpsgui %s: %s (HTTP %d)", e.Endpoint, e.Message, e.Status)
}

// IsAuth reports whether the token is missing, wrong, lacks permission, or is locked out after
// repeated failures.
func (e *Error) IsAuth() bool { return e.Status == 401 || e.Status == 403 || e.Status == 429 }

// IsAuthError reports whether err is an *Error that IsAuth.
func IsAuthError(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.IsAuth()
}

// Client talks to one agent. It is safe for concurrent use.
type Client struct {
	baseURL string
	token   string
	http    *http.Client
	// Timeout is the default per-request timeout. Slow calls (container actions, exec) use longer ones.
	Timeout time.Duration

	System      *SystemService
	Docker      *DockerService
	Files       *FilesService
	Security    *SecurityService
	Terminal    *TerminalService
	Accounts    *AccountsService
	Backups     *BackupsService
	Deployments *DeploymentsService
}

// New returns a client for baseURL (for example https://vps.example.com/api/v1).
func New(baseURL, token string) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("vpsgui: %q is not an http(s) URL", baseURL)
	}
	c := &Client{baseURL: u.String(), token: token, http: &http.Client{}, Timeout: 15 * time.Second}
	c.System = &SystemService{c}
	c.Docker = &DockerService{c}
	c.Files = &FilesService{c}
	c.Security = &SecurityService{c}
	c.Terminal = &TerminalService{c}
	c.Accounts = &AccountsService{c}
	c.Backups = &BackupsService{c}
	c.Deployments = &DeploymentsService{c}
	return c, nil
}

// FromEnv builds a client from VPSGUI_API_URL and VPSGUI_AGENT_TOKEN, the same variables the
// vpsgui CLI reads in CI. The URL is normalised the way `vpsgui login` normalises one: a missing
// scheme is added (http for localhost and bare IPs, https otherwise), trailing slashes are dropped
// and /api/v1 is appended, so VPSGUI_API_URL=http://127.0.0.1:46509 works rather than 404ing.
func FromEnv() (*Client, error) {
	base := strings.TrimSpace(os.Getenv("VPSGUI_API_URL"))
	if base == "" {
		return nil, errors.New("vpsgui: VPSGUI_API_URL is not set")
	}
	return New(normaliseURL(base), os.Getenv("VPSGUI_AGENT_TOKEN"))
}

// normaliseURL turns what an operator pastes from the address bar into an API root. It must match
// normaliseUrl in sdk/node/src/config.ts and normalise_url in sdk/python/vpsgui/config.py.
func normaliseURL(raw string) string {
	u := strings.TrimSpace(raw)
	if lower := strings.ToLower(u); !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
		host := strings.SplitN(strings.SplitN(u, "/", 2)[0], ":", 2)[0]
		if host == "localhost" || host == "127.0.0.1" || isIPv4(host) {
			u = "http://" + u
		} else {
			u = "https://" + u
		}
	}
	u = strings.TrimRight(u, "/")
	if !strings.HasSuffix(u, "/api/v1") {
		u += "/api/v1"
	}
	return u
}

func isIPv4(s string) bool {
	parts := strings.Split(s, ".")
	if len(parts) != 4 {
		return false
	}
	for _, p := range parts {
		if p == "" {
			return false
		}
		for _, r := range p {
			if r < '0' || r > '9' {
				return false
			}
		}
	}
	return true
}

// WithHTTPClient replaces the http.Client (for a proxy, custom TLS roots, or tests).
func (c *Client) WithHTTPClient(h *http.Client) *Client {
	c.http = h
	return c
}

// Do calls an endpoint and decodes the JSON answer into out (which may be nil). It is exported for
// endpoints this package has no typed method for yet; decode into json.RawMessage to keep the raw
// answer.
func (c *Client) Do(ctx context.Context, method, endpoint string, body, out any, timeout time.Duration) error {
	if timeout <= 0 {
		timeout = c.Timeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return &Error{Message: err.Error(), Endpoint: endpoint}
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+endpoint, reader)
	if err != nil {
		return &Error{Message: err.Error(), Endpoint: endpoint}
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	res, err := c.http.Do(req)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return &Error{Message: fmt.Sprintf("request timed out after %s", timeout), Endpoint: endpoint}
		}
		return &Error{Message: err.Error(), Endpoint: endpoint}
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return &Error{Message: err.Error(), Status: res.StatusCode, Endpoint: endpoint}
	}

	if res.StatusCode < 200 || res.StatusCode > 299 {
		msg := fmt.Sprintf("HTTP %d %s", res.StatusCode, http.StatusText(res.StatusCode))
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(raw, &e) == nil && e.Error != "" {
			msg = e.Error
		}
		return &Error{Message: msg, Status: res.StatusCode, Endpoint: endpoint}
	}
	if out == nil || res.StatusCode == http.StatusNoContent || len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return &Error{Message: "the agent sent something that is not the expected JSON: " + err.Error(), Status: res.StatusCode, Endpoint: endpoint}
	}
	return nil
}

func (c *Client) get(ctx context.Context, endpoint string, out any) error {
	return c.Do(ctx, http.MethodGet, endpoint, nil, out, 0)
}

func (c *Client) post(ctx context.Context, endpoint string, body, out any, timeout time.Duration) error {
	return c.Do(ctx, http.MethodPost, endpoint, body, out, timeout)
}

// Health is the liveness probe, and the one endpoint that needs no token.
func (c *Client) Health(ctx context.Context) (string, error) {
	var r struct {
		Status string `json:"status"`
	}
	err := c.get(ctx, "/health", &r)
	return r.Status, err
}

// Info returns the agent version, its file roots, and which optional features are set up.
func (c *Client) Info(ctx context.Context) (*AgentInfo, error) {
	var r AgentInfo
	return &r, c.get(ctx, "/agent/info", &r)
}

func q(path string) string { return url.QueryEscape(path) }
