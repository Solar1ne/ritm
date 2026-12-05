package workoutimport_test

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
	"rhythm/internal/workoutimport"
)

type snapshot struct {
	record rhythm.Record
	owner  string
}

func (s *snapshot) Read(ctx context.Context, owner string) (rhythm.Record, error) {
	s.owner = owner
	return s.record, ctx.Err()
}

type diaryChanges struct {
	record rhythm.Record
	owner  string
}

func (s *diaryChanges) Update(ctx context.Context, owner string, change func(rhythm.Record) (rhythm.Record, error)) (rhythm.Record, error) {
	s.owner = owner
	if err := ctx.Err(); err != nil {
		return rhythm.Record{}, err
	}
	next, err := change(s.record)
	if err == nil {
		s.record = next
	}
	return next, err
}

func TestSubmitAndPreviewUseIndependentPorts(t *testing.T) {
	ctx := t.Context()
	now := time.Date(2026, 10, 17, 12, 0, 0, 0, time.UTC)
	const owner = "test-owner"
	profile := rhythm.Profile{Goal: "tone", Experience: "beginner", Days: []int{0, 2, 4}, Minutes: 45}
	record, err := rhythm.SetProfileAt(rhythm.Record{}, 0, profile, now)
	if err != nil {
		t.Fatal(err)
	}
	writer := &diaryChanges{record: record}
	commands := workoutimport.NewCommands(writer, nil, now.Location(), func() time.Time { return now })
	input := importjobs.Input{Revision: record.Revision, Format: "csv", Content: "id,date,kind,minutes\nfirst,2026-10-16,running,20\n"}
	result, err := commands.Submit(ctx, owner, input)
	if err != nil || result.Receipt != nil || writer.owner != owner || len(result.Record.Workouts) != 1 {
		t.Fatalf("synchronous import: owner=%q, workouts=%d, err=%v", writer.owner, len(result.Record.Workouts), err)
	}

	// A query can see a more recent revision than the caller used to submit.
	// The second row shares the first row's plan week, while the third has no saved week.
	content := input.Content + "second,2026-10-15,walking,10\nthird,2026-10-05,running,15\n"
	before := rhythm.Clone(writer.record)
	reader := &snapshot{record: rhythm.Clone(writer.record)}
	queries := workoutimport.NewQueries(reader, nil, now.Location(), func() time.Time { return now })
	preview, err := queries.Preview(ctx, owner, workoutimport.PreviewInput{
		Format: workoutimport.CSV, Content: content, CompletePlanned: true,
	})
	if err != nil || reader.owner != owner || preview.Revision != before.Revision || len(preview.Workouts) != 3 {
		t.Fatalf("preview: owner=%q, revision=%d, items=%d, err=%v", reader.owner, preview.Revision, len(preview.Workouts), err)
	}
	if !preview.Workouts[0].Duplicate || !preview.Workouts[0].CanComplete ||
		preview.Workouts[1].Duplicate || preview.Workouts[1].CanComplete ||
		preview.Workouts[2].Duplicate || preview.Workouts[2].CanComplete ||
		!reflect.DeepEqual(reader.record, before) {
		t.Fatal("preview flags or snapshot changed")
	}

	input.Content = content // still has the stale revision
	if _, err := commands.Submit(ctx, owner, input); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("stale submission returned %v", err)
	}
	if len(writer.record.Workouts) != 1 || writer.record.Revision != before.Revision {
		t.Fatal("conflicting import committed a partial result")
	}
}

type pendingJobs struct {
	owner string
	input importjobs.Input
}

func (p *pendingJobs) EnqueueImport(ctx context.Context, owner string, input importjobs.Input) (importjobs.Job, error) {
	p.owner, p.input = owner, input
	return importjobs.Job{ID: "job-1", Status: "pending"}, ctx.Err()
}

func TestQueuedCommandDefersParsingAndPreservesRetryKey(t *testing.T) {
	jobs := new(pendingJobs)
	commands := workoutimport.NewCommands(nil, jobs, time.UTC, func() time.Time {
		t.Fatal("queued acceptance consulted the diary clock")
		return time.Time{}
	})
	in := importjobs.Input{Revision: 12, RequestID: "retry-1", Format: "csv", Content: "malformed", CompletePlanned: true}
	result, err := commands.Submit(t.Context(), "owner", in)
	if err != nil || result.Receipt == nil || result.Receipt.Status != "pending" || jobs.input != in || jobs.owner != "owner" {
		t.Fatalf("enqueue lost input, receipt or owner: %v", err)
	}
	in.Format = "fit"
	_, err = commands.Submit(t.Context(), "owner", in)
	if !errors.Is(err, workoutimport.ErrInvalidEnvelope) || jobs.input.Format != "csv" {
		t.Fatal("unsupported envelope reached queue")
	}
}

func TestPreviewAcceptsWorkoutWhenLocalWeekBoundarySkippedMidnight(t *testing.T) {
	zone, err := time.LoadLocation("America/Argentina/Mendoza")
	if err != nil {
		t.Fatal(err)
	}
	// The October 1990 offset change skipped a local Monday midnight.
	// The workout date exists, even though its plan lookup has no valid week.
	now := time.Date(1990, 10, 25, 12, 0, 0, 0, zone)
	profile := rhythm.Profile{Goal: "tone", Experience: "beginner", Days: []int{0, 2, 4}, Minutes: 45}
	record, err := rhythm.SetProfileAt(rhythm.Record{}, 0, profile, now)
	if err != nil {
		t.Fatal(err)
	}
	queries := workoutimport.NewQueries(&snapshot{record: record}, nil, zone, func() time.Time { return now })
	preview, err := queries.Preview(t.Context(), "owner", workoutimport.PreviewInput{
		Format: workoutimport.CSV, Content: "id,date,kind,minutes\nmendoza,1990-10-16,running,20\n",
	})
	if err != nil || len(preview.Workouts) != 1 || preview.Workouts[0].CanComplete {
		t.Fatalf("valid workout without a linkable plan: %+v, %v", preview, err)
	}
}

func TestInvalidUploadFailsBeforeReadingDiaryClock(t *testing.T) {
	clock := func() time.Time {
		t.Fatal("sampled the diary date before the upload passed parsing")
		return time.Time{}
	}
	ctx := t.Context()
	const upload = "not a CSV workout"
	commands := workoutimport.NewCommands(nil, nil, time.UTC, clock)
	_, err := commands.Submit(ctx, "owner", importjobs.Input{Format: "csv", Content: upload})
	var invalid *workoutimport.InvalidUploadError
	if !errors.As(err, &invalid) {
		t.Fatalf("submit: %v", err)
	}
	queries := workoutimport.NewQueries(nil, nil, time.UTC, clock)
	_, err = queries.Preview(ctx, "owner", workoutimport.PreviewInput{Format: workoutimport.CSV, Content: upload})
	if !errors.As(err, &invalid) {
		t.Fatalf("preview: %v", err)
	}
}
