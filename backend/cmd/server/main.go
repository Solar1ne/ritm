package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	"rhythm/config"
	"rhythm/frontend"
	"rhythm/internal/accounts"
	"rhythm/internal/filestore"
	"rhythm/internal/httpapi"
	"rhythm/internal/postgresstore"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		logger.Error("server stopped", "error", err.Error())
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ai, err := configureAI(cfg.AI, os.Getenv("OPENAI_API_KEY"), os.Getenv("DEEPSEEK_API_KEY"))
	if err != nil {
		return err
	}
	location, err := time.LoadLocation(cfg.TimeZone)
	if err != nil {
		return fmt.Errorf("load time zone: %w", err)
	}
	var repository httpapi.Repository
	var importJobs httpapi.ImportJobs
	var credentials accounts.Repository
	var secret []byte
	storage := "file"
	if cfg.Database.URL != "" {
		store, err := postgresstore.Open(ctx, cfg.Database.URL)
		if err != nil {
			return err
		}
		defer store.Close()
		if err := store.Check(ctx); err != nil {
			return err
		}
		secret, err = store.SessionSecret(ctx, os.Getenv("SESSION_SECRET"))
		if err != nil {
			return err
		}
		repository, credentials, importJobs, storage = store, store, store, "postgresql"
	} else {
		store, err := filestore.New(cfg.Server.DataDir)
		if err != nil {
			return err
		}
		secret, err = store.SessionSecret(ctx, os.Getenv("SESSION_SECRET"))
		if err != nil {
			return err
		}
		repository, credentials = store, store
	}
	accountService, err := accounts.New(credentials)
	if err != nil {
		return err
	}
	static, err := fs.Sub(frontend.Assets, "static")
	if err != nil {
		return fmt.Errorf("load website: %w", err)
	}
	botToken := os.Getenv("TELEGRAM_BOT_TOKEN")
	handler, err := httpapi.New(httpapi.Config{
		ImportJobs: importJobs, Repository: repository, Storage: storage, Accounts: accountService,
		Secret: secret, BotToken: botToken, PublicURL: cfg.Server.PublicURL, TrustedProxyCIDRs: cfg.Server.TrustedProxyCIDRs,
		Location: location, Static: static, Logger: logger,
		AI: ai.client, AIProvider: ai.provider, AIModel: ai.model, AITimeout: ai.timeout, AIHourlyLimit: cfg.AI.HourlyLimit,
	})
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", cfg.Server.Address)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: max(15*time.Second, ai.timeout+10*time.Second), IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 * 1024}
	served := make(chan error, 1)
	go func() { served <- server.Serve(listener) }()
	logger.Info("rhythm listening", "address", listener.Addr().String(), "timezone", location.String(), "storage", storage, "telegram_configured", botToken != "", "ai_configured", ai.client != nil, "ai_provider", ai.provider, "ai_model", ai.model)
	select {
	case err := <-served:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdown); err != nil {
		closeErr := server.Close()
		<-served
		return errors.Join(fmt.Errorf("shutdown: %w", err), closeErr)
	}
	if err := <-served; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
