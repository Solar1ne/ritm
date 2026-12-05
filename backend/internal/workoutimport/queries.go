package workoutimport

import (
	"context"
	"errors"
	"time"

	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
)

type DiaryReader interface {
	Read(context.Context, string) (rhythm.Record, error)
}

type JobReader interface {
	ImportJob(context.Context, string, string) (importjobs.Job, error)
	RecentImports(context.Context, string) ([]importjobs.Job, error)
}

type Queries struct {
	diaries  DiaryReader
	jobs     JobReader
	location *time.Location
	clock    func() time.Time
}

func NewQueries(diaries DiaryReader, jobs JobReader, location *time.Location, clock func() time.Time) *Queries {
	return &Queries{diaries: diaries, jobs: jobs, location: location, clock: clock}
}

var ErrQueueUnavailable = errors.New("workout import queue is unavailable")

func (q *Queries) Job(ctx context.Context, owner, id string) (importjobs.Job, error) {
	if q.jobs == nil {
		return importjobs.Job{}, ErrQueueUnavailable
	}
	return q.jobs.ImportJob(ctx, owner, id)
}

func (q *Queries) Recent(ctx context.Context, owner string) ([]importjobs.Job, error) {
	if q.jobs == nil {
		return nil, ErrQueueUnavailable
	}
	return q.jobs.RecentImports(ctx, owner)
}

type PreviewInput struct {
	Format          Format
	Content         string
	CompletePlanned bool
}

type PreviewWorkout struct {
	rhythm.Workout
	Duplicate   bool `json:"duplicate"`
	CanComplete bool `json:"canComplete"`
}

type Preview struct {
	Workouts []PreviewWorkout `json:"workouts"`
	Revision uint64           `json:"revision"`
}

// Preview validates the entire upload against the latest snapshot and uses
// its revision in the result. Only Submit can persist the proposed changes.
func (q *Queries) Preview(ctx context.Context, owner string, in PreviewInput) (Preview, error) {
	workouts, err := DecodeWorkouts(ctx, in.Content, in.Format, q.location)
	if err != nil {
		return Preview{}, &InvalidUploadError{err}
	}
	now := q.clock().In(q.location)
	current, err := q.diaries.Read(ctx, owner)
	if err != nil {
		return Preview{}, err
	}
	if _, err := rhythm.ImportWorkouts(current, current.Revision, workouts, in.CompletePlanned, now); err != nil {
		return Preview{}, err
	}

	existing := make(map[string]bool, len(current.Workouts))
	for _, w := range current.Workouts {
		existing[w.ID] = true
	}
	items := make([]PreviewWorkout, len(workouts))
	loadedWeeks := make(map[string]bool)
	planned := make(map[string]bool)
	cutoff := rhythm.EditableFrom(now)
	for i, item := range workouts {
		items[i] = PreviewWorkout{Workout: item, Duplicate: existing[item.ID]}
		if item.Date < cutoff {
			continue
		}
		date, err := time.ParseInLocation(time.DateOnly, item.Date, now.Location())
		if err != nil {
			return Preview{}, err
		}
		weekStart := rhythm.WeekStart(date).Format(time.DateOnly)
		if !loadedWeeks[weekStart] {
			loadedWeeks[weekStart] = true
			week, err := rhythm.Week(current, weekStart, now)
			if err != nil {
				// No saved week, or a skipped local midnight at its boundary:
				// the workout is valid but no session can be offered.
				var invalidWeek *rhythm.ValidationError
				if errors.Is(err, rhythm.ErrNotFound) || errors.As(err, &invalidWeek) {
					continue
				}
				return Preview{}, err
			}
			for _, session := range week.Plan.Sessions {
				planned[session.ID] = session.Status == "planned"
			}
		}
		items[i].CanComplete = planned[item.Date]
	}
	return Preview{Revision: current.Revision, Workouts: items}, nil
}
