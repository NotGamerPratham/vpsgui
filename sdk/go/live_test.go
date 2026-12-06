package vpsgui

import (
	"context"
	"os"
	"testing"
)

// TestAgainstARealAgent runs when VPSGUI_TEST_URL and VPSGUI_TEST_TOKEN point at a running agent
// (CI starts one), so the types are checked against what the agent really sends, not a fake.
func TestAgainstARealAgent(t *testing.T) {
	base, tok := os.Getenv("VPSGUI_TEST_URL"), os.Getenv("VPSGUI_TEST_TOKEN")
	if base == "" {
		t.Skip("VPSGUI_TEST_URL not set")
	}
	c, err := New(base, tok)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if s, err := c.Health(ctx); err != nil || s == "" {
		t.Fatalf("health %q %v", s, err)
	}
	info, err := c.Info(ctx)
	if err != nil || info.Version == "" || len(info.FileRoots) == 0 {
		t.Fatalf("info %+v %v", info, err)
	}
	tel, err := c.System.Telemetry(ctx)
	if err != nil || tel.CPUCores < 1 || tel.MemoryTotalBytes <= 0 {
		t.Fatalf("telemetry %+v %v", tel, err)
	}
	if _, err := c.System.Processes(ctx); err != nil {
		t.Fatalf("processes %v", err)
	}
	if _, err := c.Files.List(ctx, info.FileRoots[0]); err != nil {
		t.Fatalf("files %v", err)
	}
	res, err := c.Terminal.Exec(ctx, "echo vpsgui-go-sdk")
	if err != nil || !res.Success {
		t.Fatalf("exec %+v %v", res, err)
	}
	if bad, _ := New(base, "wrong-token"); bad != nil {
		if _, err := bad.System.Telemetry(ctx); !IsAuthError(err) {
			t.Fatalf("a wrong token must be an auth error, got %v", err)
		}
	}
}
