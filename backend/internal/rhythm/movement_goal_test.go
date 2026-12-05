package rhythm_test

import (
	"errors"
	"math"
	"reflect"
	"testing"
	"time"

	"rhythm/internal/rhythm"
)

func TestMovementGoalCalendarAndHistory(t *testing.T) {
	first := now()
	current := first.AddDate(0, 0, 7)
	start := rhythm.WeekStart(first).Format(time.DateOnly)
	thisStart := rhythm.WeekStart(current).Format(time.DateOnly)
	initial := createTimed(t, first)
	distance := rhythm.MovementGoal{Metric: "distance", Target: 7.5, Kind: "run"}
	firstGoal, err := rhythm.SetMovementGoal(initial, initial.Revision, start, &distance, first)
	if err != nil || len(initial.MovementGoals) != 0 {
		t.Fatalf("first goal: %v", err)
	}
	// Dates are the diary's days. The Monday after this week must be excluded.
	firstGoal.Workouts = []rhythm.Workout{
		{Date: start, Kind: "run", Minutes: 20, DistanceMeters: ptr(1200.0)},
		{Date: "2026-10-18", Kind: "run", Minutes: 15},
		{Date: "2026-10-18", Kind: "walk", Minutes: 45, DistanceMeters: ptr(3000.0)},
		{Date: thisStart, Kind: "run", Minutes: 50, DistanceMeters: ptr(8000.0)},
	}
	retried, err := rhythm.SetMovementGoal(firstGoal, initial.Revision, start, &distance, first)
	if err != nil || !reflect.DeepEqual(retried, firstGoal) {
		t.Fatalf("duplicate write: %v", err)
	}
	count := rhythm.MovementGoal{Metric: "count", Target: 2}
	preMonday := rhythm.WeekStart(current).Add(-time.Nanosecond)
	if _, err := rhythm.SetMovementGoal(firstGoal, firstGoal.Revision, start, &count, preMonday.Add(time.Nanosecond)); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("stale calendar week: %v", err)
	}
	if _, err := rhythm.SetMovementGoal(firstGoal, 0, thisStart, &count, current); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("stale revision: %v", err)
	}
	second, err := rhythm.SetMovementGoal(firstGoal, firstGoal.Revision, thisStart, &count, current)
	if err != nil || len(second.MovementGoals) != 2 {
		t.Fatalf("new period: %v", err)
	}
	progress := rhythm.MovementGoalProgress(second, first)
	if progress.Goal == nil || *progress.Goal != distance || progress.Actual != 1.2 || progress.MissingDistance != 1 {
		t.Fatalf("historic filtered kilometres: %+v", progress)
	}
	if p := rhythm.MovementGoalProgress(second, current); p.Goal == nil || *p.Goal != count || p.Actual != 1 {
		t.Fatalf("current count: %+v", p)
	}
	minutes := rhythm.MovementGoal{Metric: "minutes", Target: 45}
	edited, err := rhythm.SetMovementGoal(second, second.Revision, thisStart, &minutes, current)
	if err != nil || len(edited.MovementGoals) != 2 || rhythm.MovementGoalProgress(edited, current).Actual != 50 {
		t.Fatalf("edit: %v", err)
	}
	reverted, err := rhythm.SetMovementGoal(edited, edited.Revision, thisStart, &distance, current)
	if err != nil || len(reverted.MovementGoals) != 1 {
		t.Fatalf("reverting to inherited goal: %v", err)
	}
	cleared, err := rhythm.SetMovementGoal(reverted, reverted.Revision, thisStart, nil, current)
	if err != nil || rhythm.MovementGoalProgress(cleared, current.AddDate(0, 0, 7)).Goal != nil || rhythm.MovementGoalProgress(cleared, first).Goal == nil {
		t.Fatalf("clear with historical preservation: %v", err)
	}
}

func TestMovementGoalValidation(t *testing.T) {
	r := createTimed(t, now())
	start := rhythm.WeekStart(now()).Format(time.DateOnly)
	bad := []rhythm.MovementGoal{
		{}, {Metric: "new", Target: 1}, {Metric: "minutes", Target: 10081}, {Metric: "minutes", Target: 1.5},
		{Metric: "count", Target: 1.5}, {Metric: "count", Target: 1, Kind: "unknown"},
		{Metric: "distance", Target: 0.001}, {Metric: "distance", Target: math.NaN()}, {Metric: "distance", Target: math.Inf(1)},
	}
	for _, goal := range bad {
		if _, err := rhythm.SetMovementGoal(r, r.Revision, start, &goal, now()); err == nil {
			t.Errorf("accepted bad goal: %+v", goal)
		}
	}
	g := rhythm.MovementGoal{Metric: "distance", Target: 1.05}
	for _, periods := range [][]rhythm.MovementGoalPeriod{
		{{WeekStart: "2026-10-13", Goal: g}},
		{{WeekStart: "2026-10-19", Goal: g}},
		{{WeekStart: start}},
		{{WeekStart: start, Goal: g}, {WeekStart: start}},
		{{WeekStart: "2026-10-05", Goal: g}, {WeekStart: start, Goal: g}},
	} {
		r.MovementGoals = periods
		if err := rhythm.ValidateArchive(r, now()); err == nil {
			t.Errorf("accepted invalid history: %+v", periods)
		}
	}
}
