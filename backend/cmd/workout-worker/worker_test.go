package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"rhythm/config"
	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
)

type testQueue struct {
	claim       *importjobs.Claim
	event       string
	claimErr    error
	completeErr error
	claimed     chan struct{}
	relayCount  int
	claimCount  int
	records     []rhythm.Workout
	failed      string
}

func (q *testQueue) RelayImport(context.Context) (string, error) {
	q.relayCount++
	return q.event, nil
}
func (q *testQueue) ClaimImport(context.Context, string, time.Duration) (*importjobs.Claim, error) {
	q.claimCount++
	if q.claimed != nil {
		close(q.claimed)
	}
	return q.claim, q.claimErr
}
func (q *testQueue) CompleteImport(_ context.Context, claim importjobs.Claim, records []rhythm.Workout, _ time.Time) (importjobs.Job, error) {
	q.records = records
	job := claim.Job
	job.Imported = len(records)
	job.ProcessCount = 1
	job.Status = "done"
	return job, q.completeErr
}
func (q *testQueue) FailImport(_ context.Context, claim importjobs.Claim, code string) (importjobs.Job, error) {
	q.failed = code
	job := claim.Job
	job.ErrorCode, job.Status = code, "failed"
	return job, nil
}
func fixtureClaim() *importjobs.Claim {
	return &importjobs.Claim{
		Job:    importjobs.Job{ID: "job-fixture", EventID: "event-fixture", Attempt: 2},
		Format: "csv", Content: "id,date,kind,minutes\nprivate-filename,2026-11-18,walking,27\n",
		Token: "private-token",
	}
}

func TestProcessOutcomes(t *testing.T) {
	transient := errors.New("storage unavailable")
	for _, tc := range []struct {
		name        string
		completeErr error
		badInput    bool
		wantCode    string
		wantErr     error
		wantLog     string
	}{
		{name: "normal", wantLog: "completed"},
		{name: "parse", badInput: true, wantCode: "invalid_file", wantLog: "failed"},
		{name: "conflicting workout id", completeErr: rhythm.ErrEntryConflict, wantCode: "conflict", wantLog: "failed"},
		{name: "capacity", completeErr: rhythm.ErrCapacity, wantCode: "capacity", wantLog: "failed"},
		{name: "invalid for current diary", completeErr: &rhythm.ValidationError{Message: "private validation detail"}, wantCode: "invalid_workouts", wantLog: "failed"},
		{name: "timeout", completeErr: transient, wantErr: transient},
		{name: "stale owner", completeErr: importjobs.ErrStaleOwner, wantErr: importjobs.ErrStaleOwner, wantLog: "stale_owner"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := &testQueue{claim: fixtureClaim(), completeErr: tc.completeErr}
			if tc.badInput {
				q.claim.Content = "private-malformed-csv"
			}
			var log bytes.Buffer
			err := runLoop(t.Context(), q, options{role: "worker", once: true}, time.UTC, slog.New(slog.NewJSONHandler(&log, nil)))
			if !errors.Is(err, tc.wantErr) || q.failed != tc.wantCode {
				t.Fatalf("err %v, failure %q", err, q.failed)
			}
			if tc.wantLog != "" && !strings.Contains(log.String(), `"msg":"`+tc.wantLog+`"`) {
				t.Fatal("missing job log:", log.String())
			}
			if strings.Contains(log.String(), "private") {
				t.Fatal("log contains private job data")
			}
			if q.relayCount != 0 || q.claimCount != 1 || tc.badInput && len(q.records) != 0 {
				t.Fatal("unexpected queue calls")
			}
			if !tc.badInput && (len(q.records) != 1 || q.records[0].Kind != "walk" || q.records[0].Minutes != 27) {
				t.Fatal("wrong decoded workout")
			}
		})
	}
}

func TestFailureAfterClaimLeavesLeaseForRecovery(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	q := &testQueue{event: "stable", claim: fixtureClaim()}
	err := runLoop(t.Context(), q, options{role: "both", once: true, crash: true}, time.UTC, logger)
	if !errors.Is(err, errSimulatedCrash) || q.relayCount != 1 || q.claimCount != 1 || q.records != nil || q.failed != "" {
		t.Fatalf("unexpected crash handling: %v", err)
	}

	// Wait until the claim has committed before simulating a graceful stop.
	q = &testQueue{claim: fixtureClaim(), claimed: make(chan struct{})}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- runLoop(ctx, q, options{role: "worker", once: true, delay: time.Hour}, time.UTC, logger)
	}()
	<-q.claimed
	cancel()
	select {
	case err = <-done:
		if !errors.Is(err, context.Canceled) || q.records != nil || q.failed != "" {
			t.Fatalf("interrupted job should be reclaimable: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("worker did not stop during delay")
	}
}

func TestRelayRoleAndEmptyQueue(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	q := &testQueue{}
	worked, err := iteration(t.Context(), q, options{role: "relay"}, time.UTC, logger)
	if err != nil || worked || q.claimCount != 0 || q.relayCount != 1 {
		t.Fatalf("empty relay worked=%v err=%v", worked, err)
	}
	q.event = "event"
	worked, err = iteration(t.Context(), q, options{role: "both"}, time.UTC, logger)
	if err != nil || !worked || q.claimCount != 1 || q.relayCount != 2 {
		t.Fatalf("relay did not publish: worked=%v err=%v", worked, err)
	}
}

func TestOptionsRejectUnboundedOrUnsafeModes(t *testing.T) {
	t.Setenv("RHYTHM_CONFIG", "")
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"--role=x"}, {"--lease=0"}, {"--poll=0"}, {"--delay-after-claim=-1s"}, {"--delay-after-claim=1s"},
		{"--once", "--role=relay", "--crash-after-claim"}, {"--once", "--delay-after-claim=1s", "--crash-after-claim"},
		{"--worker-id=bad id"}, {"extra"},
		{"--wait-after-claim"}, {"--once", "--role=relay", "--wait-after-claim"},
		{"--once", "--wait-after-claim", "--crash-after-claim"}, {"--once", "--wait-after-claim", "--delay-after-claim=1s"},
	} {
		if _, err := parseOptions(args, io.Discard, cfg.Worker); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
	a, err := parseOptions(nil, io.Discard, cfg.Worker)
	if err != nil || a.workerID == "" || a.role != "both" {
		t.Fatalf("bad defaults: %+v, %v", a, err)
	}
}

func TestWorkerOptionsFromYAMLAndExplicitFlags(t *testing.T) {
	path := filepath.Join(t.TempDir(), "app.yml")
	if err := os.WriteFile(path, []byte("worker:\n  role: relay\n  poll: 250ms\n  lease: 5s\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RHYTHM_CONFIG", path)
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	options, err := parseOptions(nil, io.Discard, cfg.Worker)
	if err != nil || options.role != "relay" || options.poll != 250*time.Millisecond || options.lease != 5*time.Second {
		t.Fatalf("YAML defaults: %+v, err=%v", options, err)
	}
	options, err = parseOptions([]string{"--role=worker", "--lease=6s"}, io.Discard, cfg.Worker)
	if err != nil || options.role != "worker" || options.poll != 250*time.Millisecond || options.lease != 6*time.Second {
		t.Fatalf("flag overrides: %+v, err=%v", options, err)
	}
}

type daemonQueue struct {
	testQueue
	relay func(context.Context) (string, error)
	claim func(context.Context) (*importjobs.Claim, error)
}

func (q *daemonQueue) RelayImport(ctx context.Context) (string, error) { return q.relay(ctx) }
func (q *daemonQueue) ClaimImport(ctx context.Context, _ string, _ time.Duration) (*importjobs.Claim, error) {
	return q.claim(ctx)
}

func waitSignal(t *testing.T, signal <-chan struct{}) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for worker lifecycle event")
	}
}

func TestDaemonRolesProgressIndependently(t *testing.T) {
	for _, failingRole := range []string{"relay", "worker"} {
		t.Run(failingRole+" unavailable", func(t *testing.T) {
			q := &daemonQueue{}
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			failingCall, processed := make(chan struct{}), make(chan struct{})
			markFailed := sync.OnceFunc(func() { close(failingCall) })
			unavailable := errors.New("storage temporarily unavailable")
			first := true // accessed exclusively by the healthy role
			hasWork := func(ctx context.Context) bool {
				select {
				case <-ctx.Done():
					return false
				case <-failingCall:
				}
				if first {
					first = false
					return true
				}
				// The healthy loop returns to poll only after publishing or processing.
				close(processed)
				<-ctx.Done()
				return false
			}
			q.relay = func(ctx context.Context) (string, error) {
				if failingRole == "relay" {
					markFailed()
					return "", unavailable
				}
				if hasWork(ctx) {
					return "published", nil
				}
				return "", ctx.Err()
			}
			q.claim = func(ctx context.Context) (*importjobs.Claim, error) {
				if failingRole == "worker" {
					markFailed()
					return nil, unavailable
				}
				if hasWork(ctx) {
					return fixtureClaim(), nil
				}
				return nil, ctx.Err()
			}
			done := make(chan error, 1)
			go func() {
				done <- runLoop(ctx, q, options{role: "both", poll: time.Hour}, time.UTC, slog.New(slog.DiscardHandler))
			}()
			waitSignal(t, processed)
			cancel()
			select {
			case err := <-done:
				if !errors.Is(err, context.Canceled) {
					t.Fatal(err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("retry backoff or idle wait did not stop")
			}
			if failingRole == "relay" && (len(q.records) != 1 || q.records[0].Minutes != 27) {
				t.Fatal("the previously queued import did not complete")
			}
		})
	}
}

func TestDaemonWaitsForRelayOnShutdown(t *testing.T) {
	relayStarted, releaseRelay := make(chan struct{}), make(chan struct{})
	workerStarted, workerStopped := make(chan struct{}), make(chan struct{})
	finishRelay := sync.OnceFunc(func() { close(releaseRelay) })
	defer finishRelay()
	q := &daemonQueue{
		relay: func(ctx context.Context) (string, error) {
			close(relayStarted)
			<-ctx.Done()
			<-releaseRelay
			return "", ctx.Err()
		},
		claim: func(ctx context.Context) (*importjobs.Claim, error) {
			close(workerStarted)
			<-ctx.Done()
			close(workerStopped)
			return nil, ctx.Err()
		},
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- runLoop(ctx, q, options{role: "both", poll: time.Hour}, time.UTC, slog.New(slog.DiscardHandler))
	}()
	waitSignal(t, relayStarted)
	waitSignal(t, workerStarted)
	cancel()
	waitSignal(t, workerStopped)
	select {
	case err := <-done:
		t.Fatalf("daemon returned before its relay finished: %v", err)
	case <-time.After(25 * time.Millisecond):
	}
	finishRelay()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("daemon did not join its relay")
	}
}

func TestWaitAfterClaim(t *testing.T) {
	for _, action := range []string{"resume with SIGUSR1", "cancel before completion"} {
		t.Run(action, func(t *testing.T) {
			q := &testQueue{claim: fixtureClaim(), claimed: make(chan struct{})}
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			done := make(chan error, 1)
			go func() {
				done <- runLoop(ctx, q, options{role: "worker", once: true, wait: true}, time.UTC, slog.New(slog.DiscardHandler))
			}()
			waitSignal(t, q.claimed)
			select {
			case err := <-done:
				t.Fatalf("finished before release: %v", err)
			default:
			}
			if action == "resume with SIGUSR1" {
				if err := syscall.Kill(os.Getpid(), syscall.SIGUSR1); err != nil {
					t.Fatal(err)
				}
			} else {
				cancel()
			}
			select {
			case err := <-done:
				if action == "resume with SIGUSR1" {
					if err != nil || len(q.records) != 1 {
						t.Fatalf("resume: err=%v, applied=%d", err, len(q.records))
					}
				} else if !errors.Is(err, context.Canceled) || len(q.records) != 0 || q.failed != "" {
					t.Fatalf("canceled claim should remain reclaimable: %v", err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("worker remained paused")
			}
		})
	}
}
