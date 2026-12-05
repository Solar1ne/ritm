package rhythm_test

import (
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"rhythm/internal/rhythm"
)

func TestHabitLifecycle(t *testing.T) {
	at := now()
	original := createTimed(t, at)
	first := at.AddDate(0, 0, -7).Format(time.DateOnly)
	today := at.Format(time.DateOnly)
	h := rhythm.HabitSettings{ID: "walk", Name: "  Выйти на прогулку  ", WeeklyTarget: 3, StartDate: first}
	r, err := rhythm.SetHabit(original, original.Revision, h, at)
	if err != nil || len(original.Habits) != 0 || r.Revision != original.Revision+1 {
		t.Fatalf("create: %v", err)
	}
	if r.Habits[0].Name != strings.TrimSpace(h.Name) {
		t.Fatal("name not trimmed")
	}
	h = r.Habits[0].HabitSettings
	var marked rhythm.Record
	for _, date := range []string{today, first} {
		marked, err = rhythm.SetHabitDate(r, r.Revision, h.ID, date, true, at)
		if err != nil || slices.Contains(r.Habits[0].Dates, date) {
			t.Fatalf("first mark mutated input: %v", err)
		}
		retry, err := rhythm.SetHabitDate(marked, r.Revision, h.ID, date, true, at)
		if err != nil || !reflect.DeepEqual(retry, marked) {
			t.Fatalf("unsafe retry: %v", err)
		}
		r = marked
	}
	if !slices.Equal(r.Habits[0].Dates, []string{first, today}) {
		t.Fatal("dates out of order")
	}
	if _, err = rhythm.SetHabitDate(r, original.Revision, h.ID, today, false, at); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatal("stale removal allowed", err)
	}
	h.WeeklyTarget, h.Name, h.Archived = 4, "Движение", true
	r, err = rhythm.SetHabit(r, r.Revision, h, at)
	if err != nil || !r.Habits[0].Archived || len(r.Habits[0].Dates) != 2 {
		t.Fatal("lost archive history", err)
	}
	if _, err = rhythm.SetHabitDate(r, r.Revision, h.ID, today, false, at); err == nil {
		t.Fatal("edited archive")
	}
	backup := wellnessBackup(r)
	backup.Habits = r.Habits
	restored, err := rhythm.Restore(rhythm.Record{}, 0, backup, at)
	if err != nil || !reflect.DeepEqual(restored.Habits, r.Habits) {
		t.Fatalf("restore mismatch: %v", err)
	}
	h.Archived = false
	r, err = rhythm.SetHabit(restored, restored.Revision, h, at)
	if err != nil {
		t.Fatal(err)
	}
	r, err = rhythm.SetHabitDate(r, r.Revision, h.ID, today, false, at)
	if err != nil || !slices.Equal(r.Habits[0].Dates, []string{first}) || len(restored.Habits[0].Dates) != 2 {
		t.Fatal("incorrect unmark or aliased history", err)
	}
	r, err = rhythm.DeleteHabit(r, r.Revision, h.ID)
	if err != nil || len(r.Habits) != 0 {
		t.Fatal("delete", err)
	}
}

func TestHabitValidation(t *testing.T) {
	at := now()
	record := createTimed(t, at)
	base := rhythm.HabitSettings{ID: "test", Name: "Прогулка", WeeklyTarget: 4, StartDate: at.AddDate(0, 0, -3).Format(time.DateOnly)}
	for _, tc := range []struct {
		name   string
		change func(*rhythm.HabitSettings)
	}{
		{"id", func(h *rhythm.HabitSettings) { h.ID = "🙃" }},
		{"name", func(h *rhythm.HabitSettings) { h.Name = " " }},
		{"control", func(h *rhythm.HabitSettings) { h.Name = "bad\nname" }},
		{"long_name", func(h *rhythm.HabitSettings) { h.Name = strings.Repeat("я", 61) }},
		{"zero_target", func(h *rhythm.HabitSettings) { h.WeeklyTarget = 0 }},
		{"over_target", func(h *rhythm.HabitSettings) { h.WeeklyTarget = 8 }},
		{"invalid_date", func(h *rhythm.HabitSettings) { h.StartDate = "2026-02-30" }},
		{"old_date", func(h *rhythm.HabitSettings) { h.StartDate = "2020-01-01" }},
		{"future", func(h *rhythm.HabitSettings) { h.StartDate = at.AddDate(0, 0, 1).Format(time.DateOnly) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := base
			tc.change(&h)
			if _, err := rhythm.SetHabit(record, record.Revision, h, at); err == nil {
				t.Fatal("accepted invalid habit")
			}
		})
	}
	r, err := rhythm.SetHabit(record, record.Revision, base, at)
	if err != nil {
		t.Fatal(err)
	}
	changed := base
	changed.StartDate = at.Format(time.DateOnly)
	if _, err := rhythm.SetHabit(r, r.Revision, changed, at); err == nil {
		t.Fatal("moved start date")
	}
	for _, date := range []string{"2026-02-30", at.AddDate(0, 0, -5).Format(time.DateOnly), at.AddDate(0, 0, 1).Format(time.DateOnly)} {
		if _, err := rhythm.SetHabitDate(r, r.Revision, base.ID, date, true, at); err == nil {
			t.Fatal("invalid date", date)
		}
	}
	if _, err := rhythm.SetHabitDate(r, r.Revision, base.ID, base.StartDate, true, at.AddDate(0, 0, 91)); err == nil {
		t.Fatal("edited old history")
	}
	r.Habits = make([]rhythm.Habit, rhythm.MaxHabits)
	if _, err := rhythm.SetHabit(r, r.Revision, base, at); !errors.Is(err, rhythm.ErrCapacity) {
		t.Fatal(err)
	}
}

func TestHabitImportValidation(t *testing.T) {
	r := createTimed(t, now())
	base := rhythm.Habit{HabitSettings: rhythm.HabitSettings{ID: "walk", Name: "Walk", WeeklyTarget: 1, StartDate: "2026-10-12"}}
	for _, dates := range [][]string{{"2026-10-12", "2026-10-12"}, {"2026-10-14", "2026-10-12"}, {"2026-10-11"}, {"2026-10-18"}, {"no-date"}} {
		h := base
		h.Dates = dates
		backup := wellnessBackup(r)
		backup.Habits = []rhythm.Habit{h}
		if _, err := rhythm.Restore(rhythm.Record{}, 0, backup, now()); err == nil {
			t.Fatal("accepted malformed backup", dates)
		}
	}
	backup := wellnessBackup(r)
	backup.Habits = []rhythm.Habit{base, base}
	if _, err := rhythm.Restore(rhythm.Record{}, 0, backup, now()); err == nil {
		t.Fatal("accepted duplicate habit")
	}
	backup.Habits = nil
	if _, err := rhythm.Restore(rhythm.Record{}, 0, backup, now()); err != nil {
		t.Fatal("broke existing backup", err)
	}
}
