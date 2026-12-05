package main

import (
	"context"
	"log/slog"
	"time"

	"go.uber.org/fx"

	"rhythm/internal/postgresstore"
)

type queueConnection interface {
	queue
	Check(context.Context) error
	Close()
}

type queueDialer func(context.Context, string) (queueConnection, error)

func openPostgres(ctx context.Context, dsn string) (queueConnection, error) {
	return postgresstore.Open(ctx, dsn)
}

// conn is assigned on successful startup, before the dependent worker hook.
type workerPool struct {
	conn queueConnection
}

func newWorkerPool(ctx context.Context, lc fx.Lifecycle, cfg settings, dial queueDialer) *workerPool {
	pool := &workerPool{}
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			setup, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			conn, err := dial(setup, cfg.dsn)
			if err != nil {
				return err
			}
			if err := conn.Check(setup); err != nil {
				// Fx only stops hooks whose OnStart returned successfully.
				conn.Close()
				return err
			}
			pool.conn = conn
			return nil
		},
		OnStop: func(context.Context) error {
			pool.conn.Close()
			return nil
		},
	})
	return pool
}

type workerRun struct {
	done chan struct{}
	err  error // published by closing done
}

func newWorkerRun(parent context.Context, lc fx.Lifecycle, pool *workerPool, cfg settings, logger *slog.Logger) *workerRun {
	worker := &workerRun{done: make(chan struct{})}
	logger = logger.With("worker_id", cfg.options.workerID)
	var cancel context.CancelFunc
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			// This context belongs to the daemon. The start hook ends before
			// its relay and processor, including when --once waits on a claim.
			var ctx context.Context
			ctx, cancel = context.WithCancel(parent)
			logger.Info("worker_started", "role", cfg.options.role, "lease_ms", cfg.options.lease.Milliseconds())
			go func() {
				worker.err = runLoop(ctx, pool.conn, cfg.options, cfg.location, logger)
				close(worker.done)
			}()
			return nil
		},
		OnStop: func(context.Context) error {
			cancel()
			<-worker.done
			return nil
		},
	})
	return worker
}
