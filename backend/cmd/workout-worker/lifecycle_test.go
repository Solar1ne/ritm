package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"rhythm/internal/importjobs"
)

type lifecycleQueue struct {
	queue
	checkErr error
	closed   chan struct{}
}

func (q *lifecycleQueue) Check(context.Context) error { return q.checkErr }
func (q *lifecycleQueue) Close()                      { close(q.closed) }

func configureTestWorker(t *testing.T) {
	t.Helper()
	t.Setenv("RHYTHM_CONFIG", "")
	t.Setenv("DATABASE_URL", "postgres://fixture/rhythm")
	t.Setenv("TIME_ZONE", "UTC")
}

func TestLifecycleReturnsOneShotOutcome(t *testing.T) {
	configureTestWorker(t)
	unavailable := errors.New("schema unavailable")
	for _, tc := range []struct {
		name     string
		flags    []string
		q        *testQueue
		checkErr error
		want     error
	}{
		{name: "empty", q: &testQueue{}},
		{name: "crash after committed claim", flags: []string{"--crash-after-claim"}, q: &testQueue{claim: fixtureClaim()}, want: errSimulatedCrash},
		{name: "stale claim", q: &testQueue{claim: fixtureClaim(), completeErr: importjobs.ErrStaleOwner}, want: importjobs.ErrStaleOwner},
		{name: "failed readiness", q: &testQueue{}, checkErr: unavailable, want: unavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := &lifecycleQueue{queue: tc.q, checkErr: tc.checkErr, closed: make(chan struct{})}
			dial := func(_ context.Context, dsn string) (queueConnection, error) {
				if dsn != "postgres://fixture/rhythm" {
					return nil, errors.New("unexpected queue DSN")
				}
				return q, nil
			}
			err := run(t.Context(), append([]string{"--once", "--role=worker"}, tc.flags...), io.Discard, slog.New(slog.DiscardHandler), dial)
			if !errors.Is(err, tc.want) {
				t.Fatalf("got %v; want %v", err, tc.want)
			}
			select {
			case <-q.closed:
			default:
				t.Fatal("run returned before releasing the connection")
			}
			if tc.checkErr != nil && (tc.q.claimCount != 0 || tc.q.relayCount != 0) {
				t.Fatal("started polling after failed readiness")
			}
		})
	}
}

func TestLifecycleHelpSkipsPostgres(t *testing.T) {
	configureTestWorker(t)
	t.Setenv("DATABASE_URL", "")
	var stderr bytes.Buffer
	err := run(t.Context(), []string{"--help"}, &stderr, slog.New(slog.DiscardHandler), func(context.Context, string) (queueConnection, error) {
		return nil, errors.New("unexpected connection attempt")
	})
	if !errors.Is(err, flag.ErrHelp) || stderr.Len() == 0 {
		t.Fatalf("help: %v", err)
	}
}

func TestLifecycleJoinsBothRolesBeforeClosingPool(t *testing.T) {
	configureTestWorker(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	relayRunning, workerRunning := make(chan struct{}), make(chan struct{})
	releaseRelay, workerCancelled := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(releaseRelay) })
	defer release()
	q := &lifecycleQueue{
		queue: &daemonQueue{
			relay: func(ctx context.Context) (string, error) {
				close(relayRunning)
				<-ctx.Done()
				<-releaseRelay
				return "", ctx.Err()
			},
			claim: func(ctx context.Context) (*importjobs.Claim, error) {
				close(workerRunning)
				<-ctx.Done()
				close(workerCancelled)
				return nil, ctx.Err()
			},
		},
		closed: make(chan struct{}),
	}
	result := make(chan error, 1)
	go func() {
		result <- run(ctx, []string{"--role=both"}, io.Discard, slog.New(slog.DiscardHandler), func(context.Context, string) (queueConnection, error) { return q, nil })
	}()
	waitSignal(t, relayRunning)
	waitSignal(t, workerRunning)
	cancel()
	waitSignal(t, workerCancelled)
	select {
	case <-q.closed:
		t.Fatal("closed the pool while relay was still running")
	default:
	}
	release()
	waitSignal(t, q.closed)
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("shutdown: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("worker shutdown did not return")
	}
}

// delayedReady holds readiness until shutdown, like PostgreSQL during startup.
type delayedReady struct {
	*lifecycleQueue
	checking chan struct{}
}

func (q *delayedReady) Check(ctx context.Context) error {
	close(q.checking)
	<-ctx.Done()
	return ctx.Err()
}
func TestCancelledStartupReleasesQueueBeforeReturn(t *testing.T) {
	configureTestWorker(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	q := &delayedReady{
		lifecycleQueue: &lifecycleQueue{queue: &testQueue{}, closed: make(chan struct{})},
		checking:       make(chan struct{}),
	}
	result := make(chan error, 1)
	go func() {
		result <- run(ctx, nil, io.Discard, slog.New(slog.DiscardHandler), func(context.Context, string) (queueConnection, error) { return q, nil })
	}()
	waitSignal(t, q.checking)
	cancel()
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("startup cancellation: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("startup ignored cancellation")
	}
	select {
	case <-q.closed:
	default:
		t.Fatal("startup returned before closing the failed connection")
	}
}
