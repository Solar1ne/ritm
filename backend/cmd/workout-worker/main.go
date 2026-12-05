// Command workout-worker relays durable outbox events and processes workout imports.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	"go.uber.org/fx"

	"rhythm/config"
	"rhythm/internal/importjobs"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:], os.Stderr, logger, openPostgres)
	stop()
	switch {
	case err == nil, errors.Is(err, flag.ErrHelp), errors.Is(err, context.Canceled):
	case errors.Is(err, errSimulatedCrash):
		os.Exit(75)
	case errors.Is(err, importjobs.ErrStaleOwner):
		os.Exit(3)
	default:
		logger.Error("worker_stopped", "error", err.Error())
		os.Exit(1)
	}
}

type settings struct {
	options  options
	location *time.Location
	dsn      string
}

func workerSettings(cfg config.Config, args []string, output io.Writer) (settings, error) {
	o, err := parseOptions(args, output, cfg.Worker)
	if err != nil {
		return settings{}, err
	}
	loc, err := time.LoadLocation(cfg.TimeZone)
	if err != nil {
		return settings{}, fmt.Errorf("load TIME_ZONE: %w", err)
	}
	if cfg.Database.URL == "" {
		return settings{}, errors.New("configure database.url or set DATABASE_URL for the PostgreSQL import queue")
	}
	return settings{options: o, location: loc, dsn: cfg.Database.URL}, nil
}

func run(ctx context.Context, args []string, output io.Writer, logger *slog.Logger, dial queueDialer) error {
	var worker *workerRun
	app := fx.New(
		fx.NopLogger,
		fx.Supply(logger, dial),
		fx.Provide(
			func() context.Context { return ctx },
			config.Load,
			func(cfg config.Config) (settings, error) { return workerSettings(cfg, args, output) },
			newWorkerPool, newWorkerRun,
		),
		fx.Populate(&worker),
	)
	// The database hook bounds startup I/O and observes ctx. Let Fx finish
	// rollback even if SIGTERM arrives while it is checking the database.
	if err := app.Start(context.Background()); err != nil {
		return err
	}
	select {
	case <-worker.done:
	case <-ctx.Done():
	}
	// All queue calls accept cancellation. Wait for the loops before releasing
	// the pool, including a SIGTERM during an unfinished claim.
	if err := app.Stop(context.Background()); err != nil {
		return err
	}
	return worker.err
}
