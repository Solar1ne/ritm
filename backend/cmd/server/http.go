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
	"time"

	"go.uber.org/fx"

	"rhythm/config"
	"rhythm/frontend"
	"rhythm/internal/accounts"
	"rhythm/internal/httpapi"
)

func apiSettings(cfg config.Config, logger *slog.Logger) (httpapi.Config, error) {
	ai, err := configureAI(cfg.AI, os.Getenv("OPENAI_API_KEY"), os.Getenv("DEEPSEEK_API_KEY"))
	if err != nil {
		return httpapi.Config{}, err
	}
	location, err := time.LoadLocation(cfg.TimeZone)
	if err != nil {
		return httpapi.Config{}, fmt.Errorf("load time zone: %w", err)
	}
	static, err := fs.Sub(frontend.Assets, "static")
	if err != nil {
		return httpapi.Config{}, fmt.Errorf("load website: %w", err)
	}
	return httpapi.Config{
		BotToken: os.Getenv("TELEGRAM_BOT_TOKEN"), PublicURL: cfg.Server.PublicURL, TrustedProxyCIDRs: cfg.Server.TrustedProxyCIDRs,
		Location: location, Static: static, Logger: logger,
		AI: ai.client, AIProvider: ai.provider, AIModel: ai.model, AITimeout: ai.timeout, AIHourlyLimit: cfg.AI.HourlyLimit,
	}, nil
}

type httpService struct {
	server *http.Server
	done   chan struct{}
	// serveErr is written once by Serve and read only after done closes.
	serveErr error
}

func manageHTTP(startup context.Context, lc fx.Lifecycle, cfg config.Config, settings httpapi.Config, db *storage) *httpService {
	s := &httpService{
		server: &http.Server{
			ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
			WriteTimeout: max(15*time.Second, settings.AITimeout+10*time.Second),
			IdleTimeout:  60 * time.Second, MaxHeaderBytes: 16 * 1024,
		},
		done: make(chan struct{}),
	}
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			if err := startup.Err(); err != nil {
				return err
			}
			accountService, err := accounts.New(db.store)
			if err != nil {
				return err
			}
			settings.Repository, settings.Accounts, settings.ImportJobs = db.store, accountService, db.imports
			settings.Social = db.store
			settings.Storage, settings.Secret = db.kind, db.secret
			handler, err := httpapi.New(settings)
			if err != nil {
				return err
			}
			listener, err := (&net.ListenConfig{}).Listen(startup, "tcp", cfg.Server.Address)
			if err != nil {
				return fmt.Errorf("listen: %w", err)
			}
			s.server.Handler = handler
			go s.serve(listener)
			settings.Logger.Info("rhythm listening", "address", listener.Addr().String(), "timezone", settings.Location.String(), "storage", db.kind,
				"telegram_configured", settings.BotToken != "", "ai_configured", settings.AI != nil, "ai_provider", settings.AIProvider, "ai_model", settings.AIModel)
			return nil
		},
		OnStop: s.stop,
	})
	return s
}

func (s *httpService) serve(listener net.Listener) {
	defer close(s.done)
	if err := s.server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		s.serveErr = err
	}
}

func (s *httpService) stop(ctx context.Context) error {
	drain, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	err := s.server.Shutdown(drain)
	if err != nil {
		err = errors.Join(fmt.Errorf("shutdown: %w", err), s.server.Close())
	}
	<-s.done
	return errors.Join(err, s.serveErr)
}
