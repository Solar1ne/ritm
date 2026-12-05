package diary

import (
	"context"
	"errors"
	"testing"
	"time"

	"rhythm/internal/rhythm"
)

type readDiary func(context.Context, string) (rhythm.Record, error)

func (read readDiary) Read(ctx context.Context, owner string) (rhythm.Record, error) {
	return read(ctx, owner)
}

func TestStateSeparatesLegacyConversionFromCurrentReads(t *testing.T) {
	at := time.Date(2026, 10, 17, 8, 0, 0, 0, time.UTC)
	cfg := rhythm.Profile{Name: "Анна", Goal: "tone", Experience: "beginner", Days: []int{0, 2, 4}, Minutes: 45}
	current, err := rhythm.SetProfileAt(rhythm.Blank(), 0, cfg, at)
	if err != nil {
		t.Fatal(err)
	}
	legacy := current
	legacy.Version = 0 // A saved week alone does not prove that a legacy record was converted.
	for _, tc := range []struct {
		name    string
		record  rhythm.Record
		date    time.Time
		advance bool
	}{
		{"new guest", rhythm.Blank(), at, false},
		{"current", current, at, false},
		{"next week", current, at.AddDate(0, 0, 7), true},
		{"legacy", legacy, at, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			q := readDiary(func(got context.Context, owner string) (rhythm.Record, error) {
				if got != ctx || owner != "owner" {
					t.Fatal("lost context or owner")
				}
				return tc.record, nil
			})
			snapshot, err := ReadState(ctx, q, "owner", func() time.Time { return tc.date })
			if err != nil || snapshot.NeedsAdvance != tc.advance || !snapshot.AsOf.Equal(tc.date) || snapshot.Record.Revision != tc.record.Revision {
				t.Fatalf("advance=%v revision=%d err=%v", snapshot.NeedsAdvance, snapshot.Record.Revision, err)
			}
		})
	}
}

func TestStatePreservesReadFailure(t *testing.T) {
	q := readDiary(func(context.Context, string) (rhythm.Record, error) {
		return rhythm.Record{}, context.Canceled
	})
	if _, err := ReadState(t.Context(), q, "owner", time.Now); !errors.Is(err, context.Canceled) {
		t.Fatalf("read error = %v", err)
	}
}

func TestStateUsesCalendarDateAfterReading(t *testing.T) {
	sunday := time.Date(2026, 10, 18, 23, 59, 59, 0, time.UTC)
	now := sunday
	profile := rhythm.Profile{Name: "Иван", Goal: "tone", Experience: "beginner", Days: []int{0, 2, 4}, Minutes: 45}
	record, err := rhythm.SetProfileAt(rhythm.Blank(), 0, profile, now)
	if err != nil {
		t.Fatal(err)
	}
	q := readDiary(func(context.Context, string) (rhythm.Record, error) {
		now = sunday.Add(time.Second)
		return record, nil
	})
	snapshot, err := ReadState(t.Context(), q, "owner", func() time.Time { return now })
	if err != nil || !snapshot.NeedsAdvance || !snapshot.AsOf.Equal(now) {
		t.Fatalf("midnight during read: advance=%v asOf=%v err=%v", snapshot.NeedsAdvance, snapshot.AsOf, err)
	}
}
