package vpsgui

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const token = "test-token-0123456789"

// fakeAgent answers like the agent: health without a token, everything else needs the bearer token.
func fakeAgent(t *testing.T) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("/api/v1/", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(401)
			w.Write([]byte(`{"error":"Unauthorized"}`))
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v1/system/telemetry":
			w.Write([]byte(`{"cpuPercent":12.5,"ramPercent":40,"tempC":null,"cpuCores":4,"loadAverage":[0.1,0.2,0.3],"osName":"Ubuntu"}`))
		case "GET /api/v1/files":
			if r.URL.Query().Get("path") != "/etc/a b&c" {
				t.Errorf("path not escaped round-trip: %q", r.URL.Query().Get("path"))
			}
			w.Write([]byte(`[{"name":"hosts","path":"/etc/hosts","type":"file","readable":true}]`))
		case "POST /api/v1/terminal/exec":
			if r.Header.Get("Content-Type") != "application/json" {
				t.Errorf("content type %q", r.Header.Get("Content-Type"))
			}
			var body struct{ Command string }
			json.NewDecoder(r.Body).Decode(&body)
			w.Write([]byte(`{"success":true,"output":"ran ` + body.Command + `","command":"` + body.Command + `"}`))
		case "POST /api/v1/auth/accounts":
			var body map[string]any
			json.NewDecoder(r.Body).Decode(&body)
			if _, has := body["role"]; has {
				t.Errorf("an empty role must be left out so the agent picks the default")
			}
			w.Write([]byte(`{"user":{"id":"u1","username":"alice","role":"owner"}}`))
		case "GET /api/v1/slow":
			time.Sleep(300 * time.Millisecond)
			w.Write([]byte(`{}`))
		case "GET /api/v1/proxy-error":
			w.WriteHeader(502)
			w.Write([]byte(`<html>bad gateway</html>`))
		default:
			w.WriteHeader(404)
			w.Write([]byte(`{"error":"Not found"}`))
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestTypedCallsWithTheToken(t *testing.T) {
	srv := fakeAgent(t)
	c, err := New(srv.URL+"/api/v1/", token)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	if s, err := c.Health(ctx); err != nil || s != "ok" {
		t.Fatalf("health %q %v", s, err)
	}
	tel, err := c.System.Telemetry(ctx)
	if err != nil || tel.CPUPercent != 12.5 || tel.CPUCores != 4 || tel.TempC != nil || len(tel.LoadAverage) != 3 {
		t.Fatalf("telemetry %+v %v", tel, err)
	}
	files, err := c.Files.List(ctx, "/etc/a b&c")
	if err != nil || len(files) != 1 || !files[0].Readable {
		t.Fatalf("files %+v %v", files, err)
	}
	res, err := c.Terminal.Exec(ctx, "uptime")
	if err != nil || !res.Success || res.Output != "ran uptime" {
		t.Fatalf("exec %+v %v", res, err)
	}
	acct, err := c.Accounts.Create(ctx, "alice", "a-long-password", "")
	if err != nil || acct.Username != "alice" || acct.Role != "owner" {
		t.Fatalf("account %+v %v", acct, err)
	}
}

func TestErrorsCarryTheStatusAndTheAgentsMessage(t *testing.T) {
	srv := fakeAgent(t)
	ctx := context.Background()

	bad, _ := New(srv.URL+"/api/v1", "wrong")
	_, err := bad.System.Telemetry(ctx)
	var e *Error
	if !errors.As(err, &e) || e.Status != 401 || e.Message != "Unauthorized" || e.Endpoint != "/system/telemetry" || !IsAuthError(err) {
		t.Fatalf("got %#v", err)
	}

	c, _ := New(srv.URL+"/api/v1", token)
	err = c.Do(ctx, "GET", "/proxy-error", nil, nil, 0)
	if !errors.As(err, &e) || e.Status != 502 || !strings.Contains(e.Message, "Bad Gateway") || IsAuthError(err) {
		t.Fatalf("non-JSON error page: %#v", err)
	}

	err = c.Do(ctx, "GET", "/slow", nil, nil, 50*time.Millisecond)
	if !errors.As(err, &e) || e.Status != 0 || !strings.Contains(e.Message, "timed out") {
		t.Fatalf("timeout: %#v", err)
	}
}

func TestBadBaseURLsAreRefused(t *testing.T) {
	for _, u := range []string{"", "vps.example.com", "ftp://x", "http://"} {
		if _, err := New(u, token); err == nil {
			t.Errorf("%q accepted", u)
		}
	}
	t.Setenv("VPSGUI_API_URL", "")
	if _, err := FromEnv(); err == nil {
		t.Error("FromEnv accepted an empty URL")
	}
	t.Setenv("VPSGUI_API_URL", "https://vps.example.com/api/v1")
	if c, err := FromEnv(); err != nil || c.baseURL != "https://vps.example.com/api/v1" {
		t.Errorf("FromEnv %v %v", c, err)
	}
}

// VPSGUI_API_URL is normalised the way `vpsgui login` normalises a URL, so pasting the dashboard
// address works. Used raw, http://127.0.0.1:46509 sent every request to /node and got a 404.
func TestFromEnvNormalisesTheURL(t *testing.T) {
	cases := map[string]string{
		"http://127.0.0.1:46509":          "http://127.0.0.1:46509/api/v1",
		"https://vps.example.com/":        "https://vps.example.com/api/v1",
		"https://vps.example.com/api/v1/": "https://vps.example.com/api/v1",
		"127.0.0.1:46509":                 "http://127.0.0.1:46509/api/v1",
		"localhost:46509":                 "http://localhost:46509/api/v1",
		"194.62.248.20:46509":             "http://194.62.248.20:46509/api/v1",
		"vps.example.com":                 "https://vps.example.com/api/v1",
		"  https://vps.example.com  ":     "https://vps.example.com/api/v1",
	}
	for raw, want := range cases {
		t.Setenv("VPSGUI_API_URL", raw)
		c, err := FromEnv()
		if err != nil || c.baseURL != want {
			t.Errorf("VPSGUI_API_URL=%q: got %v %v, want %s", raw, c, err, want)
		}
	}
	t.Setenv("VPSGUI_API_URL", "   ")
	if _, err := FromEnv(); err == nil {
		t.Error("FromEnv accepted a blank URL")
	}
}
