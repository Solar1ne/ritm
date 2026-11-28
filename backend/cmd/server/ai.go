package main

import (
	"errors"
	"fmt"
	"time"

	"rhythm/config"
	"rhythm/internal/deepseek"
	"rhythm/internal/httpapi"
	"rhythm/internal/openai"
)

type aiConfig struct {
	client   httpapi.AIGenerator
	provider string
	model    string
	timeout  time.Duration
}

// Selection is explicit when both credentials exist. A key never reaches a
// different provider as a fallback; missing credentials leave the coach off.
func configureAI(settings config.AIConfig, openAIKey, deepSeekKey string) (aiConfig, error) {
	if err := settings.Validate(); err != nil {
		return aiConfig{}, err
	}
	provider := settings.Provider
	if provider == "" {
		if deepSeekKey != "" && openAIKey != "" {
			return aiConfig{}, errors.New("set AI_PROVIDER when both AI credentials are configured")
		}
		provider = "openai"
		if deepSeekKey != "" {
			provider = "deepseek"
		}
	}
	var c aiConfig
	var err error
	switch provider {
	case "deepseek":
		c.provider, c.model, c.timeout = "DeepSeek", settings.DeepSeekModel, 20*time.Second
		if c.model == "" {
			c.model = deepseek.DefaultModel
		}
		if deepSeekKey != "" {
			c.client, err = deepseek.New(deepseek.Config{APIKey: deepSeekKey, Model: c.model})
		}
	case "openai":
		c.provider, c.model, c.timeout = "OpenAI", settings.OpenAIModel, 3*time.Second
		if c.model == "" {
			c.model = openai.DefaultModel
		}
		if openAIKey != "" {
			c.client, err = openai.New(openai.Config{APIKey: openAIKey, Model: c.model})
		}
	default:
		return aiConfig{}, errors.New("AI_PROVIDER must be openai or deepseek")
	}
	if err != nil {
		return aiConfig{}, fmt.Errorf("configure AI: %w", err)
	}
	if settings.TimeoutSeconds != 0 {
		c.timeout = time.Duration(settings.TimeoutSeconds) * time.Second
	}
	return c, nil
}
