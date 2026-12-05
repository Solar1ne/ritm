package config

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func settingsFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "settings.yml")
	if err := os.WriteFile(p, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestDefaults(t *testing.T) {
	cfg, err := load(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	if cfg.TimeZone != "Europe/Moscow" || cfg.Server.Address != "127.0.0.1:8080" ||
		cfg.Server.DataDir != ".data" || cfg.Database.URL != "" {
		t.Fatal("defaults changed local server configuration")
	}
	if cfg.Worker != (WorkerConfig{Role: "both", Poll: 500 * time.Millisecond, Lease: 30 * time.Second}) {
		t.Fatalf("unexpected worker settings: %+v", cfg.Worker)
	}
	if err := cfg.AI.Validate(); err != nil {
		t.Fatal(err)
	}
	if cfg.AI.TimeoutSeconds != 0 || cfg.AI.HourlyLimit != 60 || cfg.AI.DeepSeekModel != "deepseek-flash" || cfg.AI.OpenAIModel != "gpt-4.1-mini" {
		t.Fatal("defaults changed AI settings")
	}
}

func TestYAMLAndEnvironmentPrecedence(t *testing.T) {
	const base = `
time_zone: UTC
server:
  address: "127.0.0.1:18081"
  data_dir: "./rhythm data"
  public_url: "https://ritm.example.org"
  trusted_proxy_cidrs: "127.0.0.1/32"
database: {url: "postgresql:///rhythm?host=/var/run/postgresql"}
ai:
  provider: deepseek
  timeout_seconds: 9
  hourly_limit: 101
  deepseek_model: yaml-model
worker: {role: worker, poll: 1s, lease: 45s}
`
	env := map[string]string{"RHYTHM_CONFIG": settingsFile(t, base), "ADDR": "127.0.0.1:19090",
		"TIME_ZONE": "", "AI_HOURLY_LIMIT": "400", "OPENAI_MODEL": "env-model",
		"RHYTHM_DOMAIN": "fallback.example.org"}
	get := func(key string) string { return env[key] }
	cfg, err := load(get)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Server != (ServerConfig{Address: "127.0.0.1:19090", DataDir: "./rhythm data", PublicURL: "https://ritm.example.org", TrustedProxyCIDRs: "127.0.0.1/32"}) || cfg.TimeZone != "UTC" {
		t.Fatalf("server=%+v, time zone=%q", cfg.Server, cfg.TimeZone)
	}
	if cfg.Database.URL != "postgresql:///rhythm?host=/var/run/postgresql" || cfg.AI.Provider != "deepseek" ||
		cfg.AI.TimeoutSeconds != 9 || cfg.AI.HourlyLimit != 400 || cfg.AI.DeepSeekModel != "yaml-model" || cfg.AI.OpenAIModel != "env-model" {
		t.Fatal("unexpected database or AI settings")
	}
	if cfg.Worker != (WorkerConfig{Role: "worker", Poll: time.Second, Lease: 45 * time.Second}) {
		t.Fatalf("worker=%+v", cfg.Worker)
	}
	env["DATABASE_URL"], env["PUBLIC_URL"] = "postgresql:///other", "https://public.example.org"
	cfg, err = load(get)
	if err != nil || cfg.Database.URL != env["DATABASE_URL"] || cfg.Server.PublicURL != env["PUBLIC_URL"] {
		t.Fatal("explicit environment overrides lost")
	}
	delete(env, "PUBLIC_URL")
	env["RHYTHM_CONFIG"] = settingsFile(t, "worker: {poll: 2s}")
	cfg, err = load(get)
	if err != nil || cfg.Server.PublicURL != "https://fallback.example.org" || cfg.Worker.Role != "both" || cfg.Worker.Lease != 30*time.Second {
		t.Fatal("domain fallback or inherited worker defaults lost")
	}
}

func TestInvalidYAML(t *testing.T) {
	const private = "private-test-marker"
	for _, tc := range []struct{ name, body string }{
		{"empty", ""}, {"no document", "# comment\n"}, {"null root", "null"}, {"root sequence", "[]"},
		{"multiple documents", "server: {}\n---\nserver: {}"}, {"trailing garbage", "server: {}\n---\n[: " + private},
		{"unknown field", "server: {" + private + ": secret}"}, {"unknown secret field", "ai: {api_key: " + private + "}"},
		{"duplicate field", "ai:\n  provider: one\n  provider: " + private},
		{"malformed", "worker: [ " + private}, {"map required", "worker: " + private},
		{"duration", "worker: {lease: " + private + "}"}, {"invalid integer", "ai: {hourly_limit: " + private + "}"},
		{"float coerced to int", "ai: {hourly_limit: 3.5}"}, {"null setting", "server: {address: null}"},
		{"integer coerced to string", "server: {address: 123}"}, {"empty address", "server: {address: \"\"}"},
		{"too large", strings.Repeat("#", (64<<10)+1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := settingsFile(t, tc.body)
			_, err := load(func(key string) string {
				if key == "RHYTHM_CONFIG" {
					return p
				}
				return ""
			})
			if err == nil || strings.Contains(err.Error(), private) {
				t.Fatal("expected a redacted configuration error")
			}
		})
	}
}

func TestExplicitMissingFile(t *testing.T) {
	t.Setenv("RHYTHM_CONFIG", filepath.Join(t.TempDir(), "absent.yml"))
	if _, err := Load(); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("expected a missing settings file, got %v", err)
	}
}

func TestAIValidationAtConsumer(t *testing.T) {
	for _, tc := range []struct{ key, value string }{
		{"AI_TIMEOUT_SECONDS", "0"}, {"AI_TIMEOUT_SECONDS", "31"}, {"AI_TIMEOUT_SECONDS", "private-test-marker"},
		{"AI_HOURLY_LIMIT", "0"}, {"AI_HOURLY_LIMIT", "10001"}, {"AI_PROVIDER", "private-test-marker"},
	} {
		t.Run(tc.key+"_"+tc.value, func(t *testing.T) {
			cfg, err := load(func(name string) string {
				if name == tc.key {
					return tc.value
				}
				return ""
			})
			if err != nil {
				t.Fatalf("AI settings broke other commands: %v", err)
			}
			if err := cfg.AI.Validate(); err == nil || strings.Contains(err.Error(), "private-test-marker") {
				t.Fatal("expected a redacted API startup error")
			}
		})
	}
}
