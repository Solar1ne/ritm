package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
	"rhythm/internal/workoutimport"
)

// Each store call owns its transaction. In combined daemon mode one relay
// and one processing loop call this store concurrently. The parser and any
// demonstration delay run after the claim has committed, without database locks.
type queue interface {
	RelayImport(context.Context) (string, error)
	ClaimImport(context.Context, string, time.Duration) (*importjobs.Claim, error)
	CompleteImport(context.Context, importjobs.Claim, []rhythm.Workout, time.Time) (importjobs.Job, error)
	FailImport(context.Context, importjobs.Claim, string) (importjobs.Job, error)
}

var errSimulatedCrash = errors.New("crash after claim")

const databaseTimeout = 10 * time.Second

func runLoop(ctx context.Context, q queue, o options, loc *time.Location, log *slog.Logger) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if o.once {
		worked, err := iteration(ctx, q, o, loc, log)
		if err == nil && !worked {
			log.Info("queue_empty")
		}
		return err
	}
	var roles sync.WaitGroup
	if o.role == "both" {
		relay := o
		relay.role = "relay"
		roles.Go(func() { pollRole(ctx, q, relay, loc, log) })
		o.role = "worker"
	}
	pollRole(ctx, q, o, loc, log)
	roles.Wait()
	return ctx.Err()
}

// Each long-running role owns its retry backoff. A failure or slow database
// operation in one role cannot prevent the other from polling the queue.
func pollRole(ctx context.Context, q queue, o options, loc *time.Location, log *slog.Logger) {
	log = log.With("role", o.role)
	backoff := time.Second
	for ctx.Err() == nil {
		worked, err := iteration(ctx, q, o, loc, log)
		if ctx.Err() != nil {
			return
		}
		wait := o.poll
		if err != nil && !errors.Is(err, importjobs.ErrStaleOwner) {
			wait = backoff
			backoff = min(2*backoff, 30*time.Second)
			log.Warn("queue_retry", "retry_in_ms", wait.Milliseconds(), "error", err.Error())
		} else {
			backoff = time.Second
			if worked {
				continue
			}
		}
		if err := sleep(ctx, wait); err != nil {
			return
		}
	}
}

func iteration(ctx context.Context, q queue, o options, loc *time.Location, log *slog.Logger) (bool, error) {
	// Subscribe before claiming. A controller that observes the committed row
	// can send SIGUSR1 even before this process gets to its wait.
	var resume chan os.Signal
	if o.wait {
		resume = make(chan os.Signal, 1)
		signal.Notify(resume, syscall.SIGUSR1)
		defer signal.Stop(resume)
	}
	relayed := false
	if o.role != "worker" {
		op, cancel := context.WithTimeout(ctx, databaseTimeout)
		event, err := q.RelayImport(op)
		cancel()
		if err != nil {
			return false, err
		}
		if event != "" {
			relayed = true
			log.Info("outbox_published", "event_id", event, "job_id", event)
		}
	}
	if o.role == "relay" {
		return relayed, nil
	}
	op, cancel := context.WithTimeout(ctx, databaseTimeout)
	claim, err := q.ClaimImport(op, o.workerID, o.lease)
	cancel()
	if err != nil || claim == nil {
		return relayed, err
	}
	log = log.With("job_id", claim.ID, "event_id", claim.EventID, "attempt", claim.Attempt)
	log.Info("claimed")
	if o.crash {
		log.Warn("crash_after_claim")
		return true, errSimulatedCrash
	}
	if resume != nil {
		select {
		case <-ctx.Done():
			return true, ctx.Err()
		case <-resume:
		}
	}
	if o.delay > 0 {
		if err := sleep(ctx, o.delay); err != nil {
			return true, err
		}
	}
	job, err := process(ctx, q, *claim, loc)
	switch {
	case errors.Is(err, importjobs.ErrStaleOwner):
		log.Warn("stale_owner")
	case err != nil:
		return true, fmt.Errorf("job %s attempt %d: %w", claim.ID, claim.Attempt, err)
	case job.Status == "failed":
		log.Warn("failed", "error_code", job.ErrorCode, "process_count", job.ProcessCount)
	default:
		log.Info("completed", "imported", job.Imported, "duplicates", job.Duplicates, "process_count", job.ProcessCount)
	}
	return true, err
}

func process(ctx context.Context, q queue, claim importjobs.Claim, loc *time.Location) (importjobs.Job, error) {
	records, err := workoutimport.DecodeWorkouts(ctx, claim.Content, workoutimport.Format(claim.Format), loc)
	if ctx.Err() != nil {
		return importjobs.Job{}, ctx.Err()
	}
	code := "invalid_file"
	if err == nil {
		op, cancel := context.WithTimeout(ctx, databaseTimeout)
		job, err := q.CompleteImport(op, claim, records, time.Now().In(loc))
		cancel()
		var invalid *rhythm.ValidationError
		switch {
		case errors.Is(err, rhythm.ErrCapacity):
			code = "capacity"
		case errors.Is(err, rhythm.ErrEntryConflict), errors.Is(err, rhythm.ErrConflict), errors.Is(err, rhythm.ErrPlanConflict):
			code = "conflict"
		case errors.As(err, &invalid):
			code = "invalid_workouts"
		default:
			return job, err
		}
	}
	op, cancel := context.WithTimeout(ctx, databaseTimeout)
	defer cancel()
	return q.FailImport(op, claim, code)
}

func sleep(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
