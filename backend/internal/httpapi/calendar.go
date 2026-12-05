package httpapi

import (
	"context"
	"errors"

	"rhythm/internal/diary"
	"rhythm/internal/rhythm"
)

func (s *Server) readWeek(ctx context.Context, id, weekStart string) (rhythm.WeekView, error) {
	snapshot, err := diary.ReadState(ctx, s.repo, id, s.now)
	if err != nil {
		return rhythm.WeekView{}, err
	}
	view, err := rhythm.Week(snapshot.Record, weekStart, snapshot.AsOf)
	// A saved week remains readable even when adding this week's snapshot
	// would exceed capacity. Older record versions still need conversion.
	legacyWeek := err == nil && snapshot.Record.Version < rhythm.RecordVersion
	if snapshot.NeedsAdvance && (legacyWeek || errors.Is(err, rhythm.ErrNotFound)) {
		record, err := s.diaryCommands.AdvanceCalendar(ctx, id)
		if err != nil {
			return rhythm.WeekView{}, err
		}
		return rhythm.Week(record, weekStart, s.now())
	}
	return view, err
}

// calendarRecord advances saved calendar weeks when possible. A full archive
// must remain accessible through reads and authentication: reload the committed
// aggregate after a rejected rollover, and let state project current defaults
// without adding unsaved weeks to its history.
func (s *Server) calendarRecord(ctx context.Context, id string) (rhythm.Record, error) {
	record, err := s.diaryCommands.AdvanceCalendar(ctx, id)
	if errors.Is(err, rhythm.ErrCapacity) {
		return s.repo.Read(ctx, id)
	}
	return record, err
}
