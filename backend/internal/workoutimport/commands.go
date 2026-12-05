package workoutimport

import (
	"context"
	"errors"
	"time"

	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
)

type DiaryWriter interface {
	Update(context.Context, string, func(rhythm.Record) (rhythm.Record, error)) (rhythm.Record, error)
}

type JobEnqueuer interface {
	// EnqueueImport commits the job and its outbox event in one transaction.
	EnqueueImport(context.Context, string, importjobs.Input) (importjobs.Job, error)
}

type Commands struct {
	diaries  DiaryWriter
	queue    JobEnqueuer
	location *time.Location
	clock    func() time.Time
}

func NewCommands(diaries DiaryWriter, queue JobEnqueuer, location *time.Location, clock func() time.Time) *Commands {
	return &Commands{diaries: diaries, queue: queue, location: location, clock: clock}
}

func (c *Commands) Queued() bool { return c.queue != nil }

// Submission contains the committed diary for a synchronous import or the
// durable receipt for an asynchronous one. A receipt does not imply completion.
type Submission struct {
	Record  rhythm.Record
	Receipt *importjobs.Job
}

var ErrInvalidEnvelope = errors.New("invalid workout upload envelope")

// InvalidUploadError distinguishes parser rejection from a conflict
// with an existing diary or a storage failure. Parser messages omit raw content.
type InvalidUploadError struct{ cause error }

func (e *InvalidUploadError) Error() string { return e.cause.Error() }
func (e *InvalidUploadError) Unwrap() error { return e.cause }

// Submit evaluates diary rules as of the local date after parsing. In queued mode the
// worker owns parsing, so a malformed file can still obtain a durable receipt.
func (c *Commands) Submit(ctx context.Context, owner string, in importjobs.Input) (Submission, error) {
	if c.Queued() {
		if (in.Format != string(CSV) && in.Format != string(TCX)) || len(in.Content) == 0 || len(in.Content) > MaxBytes {
			return Submission{}, ErrInvalidEnvelope
		}
		job, err := c.queue.EnqueueImport(ctx, owner, in)
		if err != nil {
			return Submission{}, err
		}
		return Submission{Receipt: &job}, nil
	}
	workouts, err := DecodeWorkouts(ctx, in.Content, Format(in.Format), c.location)
	if err != nil {
		return Submission{}, &InvalidUploadError{err}
	}
	now := c.clock().In(c.location)
	record, err := c.diaries.Update(ctx, owner, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.ImportWorkouts(current, in.Revision, workouts, in.CompletePlanned, now)
	})
	if err != nil {
		return Submission{}, err
	}
	return Submission{Record: record}, nil
}
