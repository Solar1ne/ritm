package rhythm

import (
	"math"
	"time"
)

// MovementGoal targets are minutes, kilometres, or a whole number of workouts.
// An empty Kind includes every recorded sport.
type MovementGoal struct {
	Metric string  `json:"metric"`
	Target float64 `json:"target"`
	Kind   string  `json:"kind,omitempty"`
}

// A period applies from its Monday until the next change. A zero Goal stops it.
type MovementGoalPeriod struct {
	WeekStart string       `json:"weekStart"`
	Goal      MovementGoal `json:"goal"`
}

type WeeklyMovementProgress struct {
	WeekStart       string        `json:"weekStart"`
	Goal            *MovementGoal `json:"goal"`
	Actual          float64       `json:"actual"`
	MissingDistance int           `json:"missingDistance,omitempty"`
}

func validateMovementGoal(g MovementGoal) error {
	if math.IsNaN(g.Target) || math.IsInf(g.Target, 0) || g.Target <= 0 {
		return invalid("Укажите положительную величину недельной цели.")
	}
	switch g.Metric {
	case "minutes":
		if g.Target > 7*24*60 || math.Trunc(g.Target) != g.Target {
			return invalid("Укажите целое число минут от 1 до 10080.")
		}
	case "count":
		if g.Target > MaxWorkouts || math.Trunc(g.Target) != g.Target {
			return invalid("Укажите целое число тренировок от 1 до 500.")
		}
	case "distance":
		if g.Target < 0.01 || g.Target > 7000 || math.Abs(g.Target*100-math.Round(g.Target*100)) > 1e-8 {
			return invalid("Укажите от 0,01 до 7000 км с точностью до сотых.")
		}
	default:
		return invalid("Выберите время, дистанцию или число тренировок.")
	}
	if g.Kind != "" && !validWorkoutKind(g.Kind) {
		return invalid("Неизвестный вид тренировки для цели.")
	}
	return nil
}

func validateMovementGoalHistory(periods []MovementGoalPeriod, now time.Time) error {
	var previous MovementGoalPeriod
	for _, period := range periods {
		start, err := time.ParseInLocation(time.DateOnly, period.WeekStart, now.Location())
		if err != nil || start.Year() < 1970 || start.Weekday() != time.Monday || start.After(now) || previous.WeekStart >= period.WeekStart || previous.Goal == period.Goal {
			return invalid("Проверьте даты и порядок изменений недельной цели.")
		}
		if period.Goal != (MovementGoal{}) {
			if err := validateMovementGoal(period.Goal); err != nil {
				return err
			}
		}
		previous = period
	}
	return nil
}

// SetMovementGoal changes the current week only. Retrying an already applied
// change is a no-op. A stale form from another week cannot alter the new week.
func SetMovementGoal(r Record, revision uint64, weekStart string, goal *MovementGoal, now time.Time) (Record, error) {
	if r.Profile == nil {
		return Record{}, invalid("Сначала создайте свой план.")
	}
	if weekStart != WeekStart(now).Format(time.DateOnly) {
		return Record{}, ErrConflict
	}
	var desired MovementGoal
	if goal != nil {
		desired = *goal
		if err := validateMovementGoal(desired); err != nil {
			return Record{}, err
		}
	}
	last := len(r.MovementGoals) - 1
	var current MovementGoal
	if last >= 0 {
		current = r.MovementGoals[last].Goal
	}
	if current == desired {
		return Clone(r), nil
	}
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	r = Clone(r)
	if last >= 0 && r.MovementGoals[last].WeekStart == weekStart {
		r.MovementGoals = r.MovementGoals[:last]
	}
	var inherited MovementGoal
	if n := len(r.MovementGoals); n > 0 {
		inherited = r.MovementGoals[n-1].Goal
	}
	if inherited != desired {
		r.MovementGoals = append(r.MovementGoals, MovementGoalPeriod{WeekStart: weekStart, Goal: desired})
	}
	r.Revision++
	return r, nil
}

// MovementGoalProgress derives totals from the recorded workouts, so imports,
// deletions and historical target changes use the same calculation everywhere.
func MovementGoalProgress(r Record, date time.Time) WeeklyMovementProgress {
	start := WeekStart(date)
	progress := WeeklyMovementProgress{WeekStart: start.Format(time.DateOnly)}
	for i := len(r.MovementGoals) - 1; i >= 0; i-- {
		p := r.MovementGoals[i]
		if p.WeekStart <= progress.WeekStart {
			if p.Goal != (MovementGoal{}) {
				progress.Goal = &p.Goal
			}
			break
		}
	}
	if progress.Goal == nil {
		return progress
	}
	goal := progress.Goal
	end := start.AddDate(0, 0, 7).Format(time.DateOnly)
	for _, workout := range r.Workouts {
		if workout.Date < progress.WeekStart || workout.Date >= end || (goal.Kind != "" && workout.Kind != goal.Kind) {
			continue
		}
		switch goal.Metric {
		case "minutes":
			progress.Actual += workout.Minutes
		case "count":
			progress.Actual++
		case "distance":
			if workout.DistanceMeters != nil {
				progress.Actual += *workout.DistanceMeters
			} else {
				progress.MissingDistance++
			}
		}
	}
	if goal.Metric == "distance" {
		progress.Actual /= 1000
	}
	return progress
}
