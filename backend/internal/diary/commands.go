// Package diary coordinates diary operations against an owner's stored aggregate.
package diary

import (
	"context"
	"time"

	"rhythm/internal/rhythm"
)

// Writer must run the callback against the latest record and commit atomically
// only if it succeeds. Revision checks belong inside this callback.
type Writer interface {
	Update(context.Context, string, func(rhythm.Record) (rhythm.Record, error)) (rhythm.Record, error)
}

type Commands struct {
	writer Writer
	now    func() time.Time
}

func NewCommands(writer Writer, now func() time.Time) Commands {
	return Commands{writer: writer, now: now}
}

func (c Commands) SetProfile(ctx context.Context, owner string, revision uint64, profile rhythm.Profile) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetProfileAt(r, revision, profile, c.now())
	})
}

func (c Commands) AddEntry(ctx context.Context, owner string, revision uint64, entry rhythm.Entry) (rhythm.Record, error) {
	at := c.now()
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.AddEntry(r, revision, entry, at)
	})
}

func (c Commands) DeleteEntry(ctx context.Context, owner string, revision uint64, entryID string) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.DeleteEntry(r, revision, entryID)
	})
}

func (c Commands) Reset(ctx context.Context, owner string, revision uint64) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.Reset(r, revision)
	})
}

func (c Commands) Restore(ctx context.Context, owner string, revision uint64, backup rhythm.Backup) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.Restore(r, revision, backup, c.now())
	})
}

func (c Commands) AdvanceCalendar(ctx context.Context, owner string) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.EnsureWeeks(r, c.now())
	})
}

func (c Commands) AcceptPlan(ctx context.Context, owner string, revision uint64, week, token string) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.AcceptNextPlan(r, revision, week, token, c.now())
	})
}

func (c Commands) CancelPlan(ctx context.Context, owner string, revision uint64, week string) (rhythm.Record, error) {
	return c.writer.Update(ctx, owner, func(r rhythm.Record) (rhythm.Record, error) {
		return rhythm.CancelAcceptedPlan(r, revision, week, c.now())
	})
}
