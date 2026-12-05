// Package config loads startup settings shared by the Ritm executables.
package config

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

//go:embed app.yml
var defaults string

type Config struct {
	TimeZone string         `yaml:"time_zone"`
	Server   ServerConfig   `yaml:"server"`
	Database DatabaseConfig `yaml:"database"`
	AI       AIConfig       `yaml:"ai"`
	Worker   WorkerConfig   `yaml:"worker"`
}

type ServerConfig struct {
	Address           string `yaml:"address"`
	DataDir           string `yaml:"data_dir"`
	PublicURL         string `yaml:"public_url"`
	TrustedProxyCIDRs string `yaml:"trusted_proxy_cidrs"`
}

type DatabaseConfig struct {
	URL string `yaml:"url"`
}

type AIConfig struct {
	Provider       string `yaml:"provider"`
	DeepSeekModel  string `yaml:"deepseek_model"`
	OpenAIModel    string `yaml:"openai_model"`
	TimeoutSeconds int    `yaml:"timeout_seconds"`
	HourlyLimit    int    `yaml:"hourly_limit"`
	envErr         error
}

type WorkerConfig struct {
	Role  string        `yaml:"role"`
	Poll  time.Duration `yaml:"poll"`
	Lease time.Duration `yaml:"lease"`
}

// Validate checks API-only settings. Other processes can use the same environment
// for migrations, bot polling or queue processing without depending on an AI client.
func (a AIConfig) Validate() error {
	switch {
	case a.envErr != nil:
		return a.envErr
	case a.Provider != "" && a.Provider != "deepseek" && a.Provider != "openai":
		return errors.New("ai.provider must be openai, deepseek or empty")
	case a.TimeoutSeconds < 0 || a.TimeoutSeconds > 30:
		return errors.New("ai.timeout_seconds must be in 0..30")
	case a.HourlyLimit < 1 || a.HourlyLimit > 10000:
		return errors.New("ai.hourly_limit must be in 1..10000")
	}
	return nil
}

// Load overlays the embedded settings with one explicitly selected YAML file,
// then applies nonempty environment overrides. It never changes the environment.
func Load() (Config, error) {
	return load(os.Getenv)
}

func load(getenv func(string) string) (Config, error) {
	var cfg Config
	schema, err := decode([]byte(defaults), nil, &cfg)
	if err != nil {
		return Config{}, fmt.Errorf("embedded app.yml: %w", err)
	}
	if path := getenv("RHYTHM_CONFIG"); path != "" {
		data, err := readFile(path)
		if err != nil {
			return Config{}, fmt.Errorf("read RHYTHM_CONFIG: %w", err)
		}
		if _, err := decode(data, schema, &cfg); err != nil {
			return Config{}, fmt.Errorf("RHYTHM_CONFIG: %w", err)
		}
	}
	for name, dest := range map[string]*string{
		"ADDR": &cfg.Server.Address, "DATA_DIR": &cfg.Server.DataDir,
		"PUBLIC_URL": &cfg.Server.PublicURL, "TRUSTED_PROXY_CIDRS": &cfg.Server.TrustedProxyCIDRs,
		"DATABASE_URL": &cfg.Database.URL, "TIME_ZONE": &cfg.TimeZone,
		"AI_PROVIDER": &cfg.AI.Provider, "DEEPSEEK_MODEL": &cfg.AI.DeepSeekModel, "OPENAI_MODEL": &cfg.AI.OpenAIModel,
	} {
		if value := getenv(name); value != "" {
			*dest = value
		}
	}
	if domain := getenv("RHYTHM_DOMAIN"); cfg.Server.PublicURL == "" && domain != "" {
		cfg.Server.PublicURL = "https://" + domain
	}
	for _, setting := range []struct {
		name string
		dest *int
		max  int
	}{
		{"AI_TIMEOUT_SECONDS", &cfg.AI.TimeoutSeconds, 30},
		{"AI_HOURLY_LIMIT", &cfg.AI.HourlyLimit, 10000},
	} {
		if raw := getenv(setting.name); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 || n > setting.max {
				cfg.AI.envErr = fmt.Errorf("%s must be an integer in 1..%d", setting.name, setting.max)
				break
			}
			*setting.dest = n
		}
	}
	if strings.TrimSpace(cfg.Server.Address) == "" || strings.TrimSpace(cfg.Server.DataDir) == "" || strings.TrimSpace(cfg.TimeZone) == "" {
		return Config{}, errors.New("server.address, server.data_dir and time_zone must be nonempty")
	}
	return cfg, nil
}

func readFile(path string) ([]byte, error) {
	const maxBytes = 64 << 10
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	data, readErr := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err := errors.Join(readErr, file.Close()); err != nil {
		return nil, err
	}
	if len(data) > maxBytes {
		return nil, errors.New("settings file exceeds 64 KiB")
	}
	return data, nil
}

func decode(data []byte, schema *yaml.Node, cfg *Config) (*yaml.Node, error) {
	var doc yaml.Node
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&doc); err != nil || len(doc.Content) != 1 || doc.Content[0].Kind != yaml.MappingNode {
		return nil, errors.New("expected a YAML mapping")
	}
	if err := decoder.Decode(new(yaml.Node)); !errors.Is(err, io.EOF) {
		return nil, errors.New("expected one YAML document")
	}
	root := doc.Content[0]
	if schema != nil {
		if err := matchTypes(root, schema); err != nil {
			return nil, err
		}
	}
	strict := yaml.NewDecoder(bytes.NewReader(data))
	strict.KnownFields(true)
	if err := strict.Decode(cfg); err != nil {
		// Parser errors can contain the raw value, including a DSN.
		return nil, errors.New("unknown or duplicate field, or invalid setting value (check durations and integers)")
	}
	return root, nil
}

// yaml.v3 otherwise coerces numbers into strings, truncates floats assigned to
// integers, and silently ignores nulls when overlaying an existing struct.
func matchTypes(value, schema *yaml.Node) error {
	if value.Kind != schema.Kind || value.ShortTag() != schema.ShortTag() {
		return fmt.Errorf("unexpected YAML type at line %d", value.Line)
	}
	if value.Kind == yaml.MappingNode {
		for i := 0; i < len(value.Content); i += 2 {
			key := value.Content[i]
			var expected *yaml.Node
			for j := 0; j < len(schema.Content); j += 2 {
				if key.Kind == yaml.ScalarNode && key.ShortTag() == "!!str" && key.Value == schema.Content[j].Value {
					expected = schema.Content[j+1]
					break
				}
			}
			if expected == nil {
				return fmt.Errorf("unknown setting at line %d", key.Line)
			}
			if err := matchTypes(value.Content[i+1], expected); err != nil {
				return err
			}
		}
	}
	return nil
}
