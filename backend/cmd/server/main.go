package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	"go.uber.org/fx"

	"rhythm/config"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, logger); err != nil {
		logger.Error("server stopped", "error", err.Error())
		os.Exit(1)
	}
}

// Startup I/O observes process cancellation. The outer Fx lifecycle waits for
// hooks to finish, so a deadline cannot strand a pool between startup and rollback.
func run(ctx context.Context, logger *slog.Logger) error {
	startup, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var server *httpService
	app := fx.New(
		fx.NopLogger,
		fx.Supply(logger),
		fx.Provide(func() context.Context { return startup }, config.Load, apiSettings, manageStorage, manageHTTP),
		fx.Invoke(manageSocialCleanup),
		fx.Populate(&server),
	)
	err := app.Start(context.Background())
	cancel()
	if err != nil {
		return err
	}
	select {
	case <-ctx.Done():
	case <-server.done:
	}
	// HTTP bounds its drain internally. Even if it times out, Fx still runs
	// the storage hook after HTTP closes the listener and joins Serve.
	return app.Stop(context.Background())
}
