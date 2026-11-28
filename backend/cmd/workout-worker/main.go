// Command workout-worker relays durable outbox events and processes workout imports.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"

	"rhythm/config"
	"rhythm/internal/importjobs"
	"rhythm/internal/postgresstore"
)

type options struct {
	role, workerID     string
	once, crash, wait  bool
	delay, lease, poll time.Duration
}

func parseOptions(args []string, output io.Writer, defaults config.WorkerConfig) (options, error) {
	var o options
	fs := flag.NewFlagSet("workout-worker", flag.ContinueOnError)
	fs.SetOutput(output)
	fs.StringVar(&o.role, "role", defaults.Role, "run relay, worker, or both")
	fs.StringVar(&o.workerID, "worker-id", "", "identifier shown in job history (default: generated per process)")
	fs.DurationVar(&o.poll, "poll", defaults.Poll, "interval while the queue is empty")
	fs.DurationVar(&o.lease, "lease", defaults.Lease, "duration of each processing claim")
	fs.BoolVar(&o.once, "once", false, "perform one iteration and exit (also exits on an empty queue)")
	fs.BoolVar(&o.crash, "crash-after-claim", false, "exit with status 75 after a committed claim; requires --once")
	fs.BoolVar(&o.wait, "wait-after-claim", false, "wait for SIGUSR1 after claiming; requires --once")
	fs.DurationVar(&o.delay, "delay-after-claim", 0, "pause after claim before processing; requires --once")
	if err := fs.Parse(args); err != nil {
		return o, err
	}
	switch {
	case fs.NArg() > 0:
		return o, errors.New("unexpected positional arguments")
	case o.role != "both" && o.role != "relay" && o.role != "worker":
		return o, errors.New("--role must be relay, worker or both")
	case o.lease < time.Millisecond || o.lease > 24*time.Hour:
		return o, errors.New("--lease must be between 1ms and 24h")
	case o.poll < time.Millisecond || o.poll > time.Minute:
		return o, errors.New("--poll must be between 1ms and 1m")
	case o.delay < 0:
		return o, errors.New("--delay-after-claim cannot be negative")
	case (o.crash && (o.delay > 0 || o.wait)) || (o.wait && o.delay > 0):
		return o, errors.New("use one failure mode at a time")
	case (o.crash || o.wait || o.delay > 0) && (!o.once || o.role == "relay"):
		return o, errors.New("failure simulation requires --once and a role that processes jobs")
	}
	if o.workerID == "" {
		o.workerID = "worker-" + rand.Text()
	}
	if len(o.workerID) > 64 || strings.IndexFunc(o.workerID, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-')
	}) >= 0 {
		return o, errors.New("--worker-id must be 1-64 letters, digits, hyphens or underscores")
	}
	return o, nil
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	err := run(logger)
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

func run(logger *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	o, err := parseOptions(os.Args[1:], os.Stderr, cfg.Worker)
	if err != nil {
		return err
	}
	loc, err := time.LoadLocation(cfg.TimeZone)
	if err != nil {
		return fmt.Errorf("load TIME_ZONE: %w", err)
	}
	if cfg.Database.URL == "" {
		return errors.New("configure database.url or set DATABASE_URL for the PostgreSQL import queue")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	setup, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	store, err := postgresstore.Open(setup, cfg.Database.URL)
	if err != nil {
		return err
	}
	defer store.Close()
	if err := store.Check(setup); err != nil {
		return err
	}
	cancel()
	logger = logger.With("worker_id", o.workerID)
	logger.Info("worker_started", "role", o.role, "lease_ms", o.lease.Milliseconds())
	return runLoop(ctx, store, o, loc, logger)
}
