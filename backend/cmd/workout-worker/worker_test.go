package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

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
	for _, args := range [][]string{
		{"--role=x"}, {"--lease=0"}, {"--poll=0"}, {"--delay-after-claim=-1s"}, {"--delay-after-claim=1s"},
		{"--once", "--role=relay", "--crash-after-claim"}, {"--once", "--delay-after-claim=1s", "--crash-after-claim"},
		{"--worker-id=bad id"}, {"extra"},
	} {
		if _, err := parseOptions(args, io.Discard); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
	a, err := parseOptions(nil, io.Discard)
	if err != nil || a.workerID == "" || a.role != "both" {
		t.Fatalf("bad defaults: %+v, %v", a, err)
	}
}
