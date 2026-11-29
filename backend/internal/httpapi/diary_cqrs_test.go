package httpapi

import (
	"strings"
	"testing"
	"time"

	"rhythm/internal/rhythm"
)

func TestCurrentStateOnlyWritesAtCalendarRollover(t *testing.T) {
	var repo capacityReadRepository
	server, _ := setup(t, "", repo.attach)
	cookie := guest(t, server)
	if repo.updates != 0 {
		t.Fatal("opening an empty diary wrote a record")
	}
	created := saveProfile(t, server, cookie, 0)
	repo.updates = 0
	read := func(path string) state {
		t.Helper()
		return requireState(t, request(t, server, "GET", path, nil, cookie), 200)
	}
	if got := read("/api/state"); got.Revision != created.Revision || repo.updates != 0 {
		t.Fatalf("reading current state triggered a write: rev=%d writes=%d", got.Revision, repo.updates)
	}
	server.clock = func() time.Time { return testNow().AddDate(0, 0, 7) }
	next := read("/api/state")
	if next.Revision != created.Revision+1 || repo.updates != 1 || len(next.Weeks) != len(created.Weeks)+1 {
		t.Fatalf("rollover: rev=%d writes=%d weeks=%d", next.Revision, repo.updates, len(next.Weeks))
	}
	if got := read("/api/export"); got.Revision != next.Revision || repo.updates != 1 {
		t.Fatalf("export replayed the rollover: rev=%d writes=%d", got.Revision, repo.updates)
	}
}

func TestWeekLookupReadsSavedWeeksWithoutWriting(t *testing.T) {
	var repo capacityReadRepository
	s, _ := setup(t, "", repo.attach)
	cookie := guest(t, s)
	saveProfile(t, s, cookie, 0)
	repo.updates = 0
	s.clock = func() time.Time { return testNow().AddDate(0, 0, 7) }

	for _, tc := range []struct {
		start   string
		updates int
	}{
		{"2026-10-12", 0}, // Saved before the calendar rolled over.
		{"2026-10-19", 1}, // First request for the new week.
		{"2026-10-19", 1}, // Same week now exists.
	} {
		w := request(t, s, "GET", "/api/weeks?weekStart="+tc.start, nil, cookie)
		if w.Code != 200 || repo.updates != tc.updates {
			t.Fatalf("week=%s status=%d updates=%d, want 200 and %d", tc.start, w.Code, repo.updates, tc.updates)
		}
	}
}

func TestWeekLookupConvertsExistingLegacySnapshot(t *testing.T) {
	s, _ := setup(t, "")
	owner := "g_" + strings.Repeat("a", 64)
	record, err := s.repo.Update(t.Context(), owner, func(current rhythm.Record) (rhythm.Record, error) {
		legacy, err := rhythm.SetProfileAt(current, current.Revision, testProfile(), testNow())
		if err != nil {
			return rhythm.Record{}, err
		}
		legacy.Version = 0
		legacy.Entries = []rhythm.Entry{{ID: "old", Date: "2026-10-16", SessionID: "2026-10-16", Status: "done"}}
		return legacy, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	view, err := s.readWeek(t.Context(), owner, "2026-10-12")
	if err != nil {
		t.Fatal(err)
	}
	if last := view.Plan.Sessions[len(view.Plan.Sessions)-1]; last.ID != "2026-10-16" || last.DetailsKnown || last.Status != "done" {
		t.Fatalf("legacy workout was projected with the current profile's plan: %+v", last)
	}
	saved, err := s.repo.Read(t.Context(), owner)
	if err != nil || saved.Version != rhythm.RecordVersion || saved.Revision != record.Revision+1 {
		t.Fatalf("legacy conversion: version=%d revision=%d err=%v", saved.Version, saved.Revision, err)
	}
}
