package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"go.uber.org/fx"

	"rhythm/config"
	"rhythm/internal/httpapi"
)

func TestHTTPStartupRollsBackStorage(t *testing.T) {
	for _, tc := range []struct {
		name   string
		origin string
	}{
		{"occupied address", ""},
		{"invalid handler configuration", "http://example.org"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			listener, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			t.Setenv("SESSION_SECRET", strings.Repeat("x", 32))
			cfg := config.Config{}
			cfg.Server.Address, cfg.Server.DataDir = listener.Addr().String(), t.TempDir()
			options := httpapi.Config{Logger: slog.New(slog.DiscardHandler), Location: time.UTC, PublicURL: tc.origin}
			closed := 0
			app := fx.New(
				fx.NopLogger,
				fx.Supply(cfg, options),
				fx.Provide(func() context.Context { return t.Context() }, manageStorage, manageHTTP),
				fx.Decorate(func(lc fx.Lifecycle, db *storage) *storage {
					// The file adapter is sufficient for exercising the real storage
					// hook. Count releases at the same boundary that closes a pgx pool.
					lc.Append(fx.StartHook(func() { db.close = func() { closed++ } }))
					return db
				}),
				fx.Invoke(func(*httpService) {}),
			)
			if err := app.Err(); err != nil {
				t.Fatal(err)
			}
			if err := app.Start(t.Context()); err == nil {
				t.Fatal("expected startup failure")
			}
			if closed != 1 {
				t.Fatalf("storage releases after rollback = %d, want 1", closed)
			}
		})
	}
}

func TestHTTPShutdownDrainsInFlightRequest(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	s := &httpService{server: &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		select {
		case <-release:
			w.WriteHeader(http.StatusNoContent)
		case <-r.Context().Done():
		}
	})}, done: make(chan struct{})}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer s.server.Close()
	go s.serve(listener)
	client := &http.Client{Timeout: 5 * time.Second}
	defer client.CloseIdleConnections()
	result := make(chan error, 1)
	go func() {
		resp, err := client.Get("http://" + listener.Addr().String())
		if err == nil {
			err = resp.Body.Close()
			if resp.StatusCode != http.StatusNoContent {
				err = errors.New("request did not finish successfully")
			}
		}
		result <- err
	}()
	select {
	case <-entered:
	case err := <-result:
		t.Fatalf("request exited before reaching handler: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("handler did not start")
	}
	stopping, stopped := make(chan struct{}), make(chan error, 1)
	s.server.RegisterOnShutdown(func() { close(stopping) })
	go func() { stopped <- s.stop(t.Context()) }()
	select {
	case <-stopping:
	case <-time.After(5 * time.Second):
		t.Fatal("shutdown did not begin")
	}
	select {
	case <-stopped:
		t.Fatal("shutdown returned with an in-flight request")
	default:
	}
	close(release)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
}

func TestHTTPUnexpectedServeFailureIsReturned(t *testing.T) {
	s := &httpService{server: &http.Server{}, done: make(chan struct{})}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	go s.serve(listener)
	select {
	case <-s.done:
	case <-time.After(5 * time.Second):
		t.Fatal("failed Serve did not notify process")
	}
	if err := s.stop(t.Context()); !errors.Is(err, net.ErrClosed) {
		t.Fatalf("unexpected Serve error: %v", err)
	}
}

func TestProcessCancellationStopsAPI(t *testing.T) {
	for _, key := range []string{"RHYTHM_CONFIG", "RHYTHM_DOMAIN", "DATABASE_URL", "SESSION_SECRET", "PUBLIC_URL", "TRUSTED_PROXY_CIDRS", "TELEGRAM_BOT_TOKEN", "AI_PROVIDER", "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "AI_TIMEOUT_SECONDS", "AI_HOURLY_LIMIT"} {
		t.Setenv(key, "")
	}
	t.Setenv("ADDR", "127.0.0.1:0")
	t.Setenv("DATA_DIR", t.TempDir())
	t.Setenv("TIME_ZONE", "UTC")
	reader, writer := io.Pipe()
	defer reader.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	result := make(chan error, 1)
	go func() {
		err := run(ctx, slog.New(slog.NewJSONHandler(writer, nil)))
		_ = writer.CloseWithError(err)
		result <- err
	}()
	var listening struct {
		Address string `json:"address"`
	}
	if err := json.NewDecoder(reader).Decode(&listening); err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 5 * time.Second}
	defer client.CloseIdleConnections()
	resp, err := client.Get("http://" + listening.Address + "/api/health")
	if err != nil {
		t.Fatal(err)
	}
	_, readErr := io.Copy(io.Discard, resp.Body)
	if err := errors.Join(readErr, resp.Body.Close()); err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("health status = %d", resp.StatusCode)
	}
	cancel()
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("process did not exit after cancellation")
	}
}
