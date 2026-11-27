package postgresstore

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"rhythm/internal/importjobs"
	"rhythm/internal/rhythm"
)

func queueFixture(t *testing.T) (*Store, string, importjobs.Input) {
	t.Helper()
	s, _ := testDatabase(t, true)
	owner := guest("a")
	if err := writeProfile(s, owner, 0); err != nil {
		t.Fatal(err)
	}
	return s, owner, importjobs.Input{RequestID: "fixture-1", Revision: 1, Format: "csv", Content: "id,date,kind,minutes\nfixture,2026-11-20,walking,15\n"}
}

func TestWorkoutQueueAtomicOutboxAndRetry(t *testing.T) {
	s, owner, input := queueFixture(t)
	ctx := context.Background()
	// An injected database error occurs after the job INSERT and aborts the entire enqueue.
	mustExec(t, s, "ALTER TABLE rhythm_import_outbox ADD CONSTRAINT injected_failure CHECK(false)")
	if _, err := s.EnqueueImport(ctx, owner, input); err == nil {
		t.Fatal("injected outbox failure ignored")
	}
	if recent, err := s.RecentImports(ctx, owner); err != nil || len(recent) != 0 {
		t.Fatalf("rolled-back job visible: %v %v", recent, err)
	}
	mustExec(t, s, "ALTER TABLE rhythm_import_outbox DROP CONSTRAINT injected_failure")
	job, err := s.EnqueueImport(ctx, owner, input)
	if err != nil || job.Status != "pending" || job.ID != job.EventID {
		t.Fatalf("enqueue: %+v %v", job, err)
	}
	if _, err := s.ImportJob(ctx, guest("b"), job.ID); !errors.Is(err, importjobs.ErrNotFound) {
		t.Fatalf("foreign read: %v", err)
	}
	if recent, err := s.RecentImports(ctx, guest("b")); err != nil || len(recent) != 0 {
		t.Fatalf("foreign list: %v %v", recent, err)
	}
	if duplicate, err := s.EnqueueImport(ctx, owner, input); err != nil || duplicate.ID != job.ID {
		t.Fatalf("lost response replay: %v %v", duplicate, err)
	}
	altered := input
	altered.Content += "changed"
	if _, err := s.EnqueueImport(ctx, owner, altered); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("request key accepted another file: %v", err)
	}
	if claim, err := s.ClaimImport(ctx, "worker", time.Second); err != nil || claim != nil {
		t.Fatalf("unpublished job delivered: %v %v", claim, err)
	}

	mustExec(t, s, "ALTER TABLE rhythm_import_outbox ADD CONSTRAINT inject_publish_failure CHECK(published_at IS NULL)")
	if _, err := s.RelayImport(ctx); err == nil {
		t.Fatal("injected relay error ignored")
	}
	if visible, err := s.ImportJob(ctx, owner, job.ID); err != nil || visible.Status != "pending" {
		t.Fatalf("partially committed relay: %v %v", visible, err)
	}
	mustExec(t, s, "ALTER TABLE rhythm_import_outbox DROP CONSTRAINT inject_publish_failure")
	if id, err := s.RelayImport(ctx); id != job.EventID || err != nil {
		t.Fatalf("relay retry: %q %v", id, err)
	}
	if id, err := s.RelayImport(ctx); id != "" || err != nil {
		t.Fatalf("published twice: %q %v", id, err)
	}
}

func TestWorkoutQueueLeaseFencesOldOwnerAndPreservesConcurrentDiaryEdit(t *testing.T) {
	s, owner, input := queueFixture(t)
	ctx := context.Background()
	job, err := s.EnqueueImport(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RelayImport(ctx); err != nil {
		t.Fatal(err)
	}
	first, err := s.ClaimImport(ctx, "first", time.Minute)
	if err != nil || first == nil || first.ID != job.ID || first.Attempt != 1 || first.Content != input.Content {
		t.Fatalf("first claim %v %v", first, err)
	}
	if claim, err := s.ClaimImport(ctx, "another", time.Minute); claim != nil || err != nil {
		t.Fatalf("double lease %v %v", claim, err)
	}
	mustExec(t, s, "UPDATE rhythm_workout_import_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE job_id=$1", job.ID)
	now := time.Now().UTC()
	workouts := []rhythm.Workout{{ID: strings.Repeat("4", 64), Date: now.Format(time.DateOnly), StartedAt: now.Format(time.RFC3339Nano), Source: "csv", Kind: "walk", Minutes: 15}}
	if _, err := s.CompleteImport(ctx, *first, workouts, now); !errors.Is(err, importjobs.ErrStaleOwner) {
		t.Fatalf("expired fence before reissue: %v", err)
	}
	second, err := s.ClaimImport(ctx, "second", time.Minute)
	if err != nil || second == nil || second.ID != first.ID || second.Token == first.Token || second.Attempt != 2 {
		t.Fatalf("reclaim: %v %v", second, err)
	}
	profile := testProfile()
	profile.Name = "concurrent edit"
	if _, err := s.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetProfileAt(r, r.Revision, profile, now)
	}); err != nil {
		t.Fatal(err)
	}
	done, err := s.CompleteImport(ctx, *second, workouts, now)
	if err != nil || done.Status != "done" || done.ProcessCount != 1 || done.Imported != 1 || done.Attempt != 2 || done.WorkerID != "second" {
		t.Fatalf("completion: %+v %v", done, err)
	}
	if _, err := s.CompleteImport(ctx, *first, workouts, now); !errors.Is(err, importjobs.ErrStaleOwner) {
		t.Fatalf("outdated completion: %v", err)
	}
	if _, err := s.FailImport(ctx, *first, "conflict"); !errors.Is(err, importjobs.ErrStaleOwner) {
		t.Fatalf("outdated failure: %v", err)
	}
	current, err := s.Read(ctx, owner)
	if err != nil || current.Profile.Name != profile.Name || len(current.Workouts) != 1 {
		t.Fatalf("concurrent edit or result lost: %v", err)
	}
	var privateDataGone bool
	if err := s.pool.QueryRow(ctx, "SELECT content IS NULL AND claim_token IS NULL AND lease_until IS NULL FROM rhythm_workout_import_jobs WHERE job_id=$1", job.ID).Scan(&privateDataGone); err != nil || !privateDataGone {
		t.Fatalf("private payload persisted: %v", err)
	}
	if retry, err := s.EnqueueImport(ctx, owner, input); err != nil || retry != done {
		t.Fatalf("replay after diary revision advanced: %+v %v", retry, err)
	}
}

func TestWorkoutQueueClearRevokesClaimAndCascadesOutbox(t *testing.T) {
	s, owner, input := queueFixture(t)
	ctx := context.Background()
	job, err := s.EnqueueImport(ctx, owner, input)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RelayImport(ctx); err != nil {
		t.Fatal(err)
	}
	claim, err := s.ClaimImport(ctx, "first", time.Minute)
	if err != nil || claim == nil {
		t.Fatalf("claim: %v", err)
	}
	if _, err := s.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) { return rhythm.Reset(r, r.Revision) }); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ImportJob(ctx, owner, job.ID); !errors.Is(err, importjobs.ErrNotFound) {
		t.Fatalf("cleared receipt still accessible: %v", err)
	}
	if _, err := s.FailImport(ctx, *claim, "invalid_file"); !errors.Is(err, importjobs.ErrStaleOwner) {
		t.Fatalf("cleared claim succeeded: %v", err)
	}
	var events int
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM rhythm_import_outbox WHERE event_id=$1", job.EventID).Scan(&events); err != nil || events != 0 {
		t.Fatalf("orphaned outbox event: %d %v", events, err)
	}
}

func TestWorkoutQueueRegistrationTransfersPendingJobAndResult(t *testing.T) {
	s, originalGuest, in := queueFixture(t)
	ctx := context.Background()
	job, err := s.EnqueueImport(ctx, originalGuest, in)
	if err != nil {
		t.Fatal(err)
	}
	assertReceipt := func(principal, status string) {
		t.Helper()
		list, err := s.RecentImports(ctx, principal)
		if err != nil {
			t.Fatal(err)
		}
		receipt, err := s.ImportJob(ctx, principal, job.ID)
		if status == "" {
			if len(list) != 0 || !errors.Is(err, importjobs.ErrNotFound) {
				t.Fatalf("unauthorized receipt visible: list=%v lookup=%v", list, err)
			}
		} else if err != nil || len(list) != 1 || list[0] != receipt || receipt.ID != job.ID || receipt.Status != status {
			t.Fatalf("owner receipt mismatch: list=%v receipt=%+v err=%v", list, receipt, err)
		}
	}
	other := guest("b")
	assertReceipt(originalGuest, "pending")
	assertReceipt(other, "")
	now := time.Now().UTC()
	grant, err := service(t, s).Register(ctx, originalGuest, in.Revision, "import-owner", "a synthetic registration password", now)
	if err != nil {
		t.Fatal(err)
	}
	assertReceipt(grant.Principal, "pending")
	assertReceipt(originalGuest, "")
	assertReceipt(other, "")
	if event, err := s.RelayImport(ctx); err != nil || event != job.EventID {
		t.Fatalf("transferred event: %q %v", event, err)
	}
	claim, err := s.ClaimImport(ctx, "worker", time.Minute)
	if err != nil || claim == nil || claim.ID != job.ID {
		t.Fatalf("transferred claim: %+v %v", claim, err)
	}
	w := rhythm.Workout{ID: strings.Repeat("5", 64), Date: now.Format(time.DateOnly), StartedAt: now.Format(time.RFC3339Nano), Source: "csv", Kind: "walk", Minutes: 15}
	if result, err := s.CompleteImport(ctx, *claim, []rhythm.Workout{w}, now); err != nil || result.ProcessCount != 1 || result.Imported != 1 {
		t.Fatalf("transferred result: %+v %v", result, err)
	}
	assertReceipt(grant.Principal, "done")
	assertReceipt(originalGuest, "")
	assertReceipt(other, "")
	diary, err := s.Read(ctx, grant.Principal)
	if err != nil || len(diary.Workouts) != 1 || diary.Workouts[0].ID != w.ID {
		t.Fatalf("transferred workout missing: %v", err)
	}
	foreign, err := s.Read(ctx, other)
	if err != nil || len(foreign.Workouts) != 0 {
		t.Fatalf("foreign diary affected: %v", err)
	}
}
