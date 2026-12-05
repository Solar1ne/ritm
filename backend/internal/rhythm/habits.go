package rhythm

import (
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const MaxHabits = 32
const MaxHabitDates = 3660

// HabitSettings can be edited independently from the check-in history. StartDate
// is fixed at creation so a later edit cannot invalidate earlier observations.
type HabitSettings struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	WeeklyTarget int    `json:"weeklyTarget"`
	StartDate    string `json:"startDate"`
	Archived     bool   `json:"archived"`
}

type Habit struct {
	HabitSettings
	Dates []string `json:"dates"`
}

func cloneHabits(habits []Habit) []Habit {
	out := slices.Clone(habits)
	for i := range out {
		out[i].Dates = slices.Clone(out[i].Dates)
	}
	return out
}

func (settings HabitSettings) validate(now time.Time) error {
	if !validMeasurementID(settings.ID) {
		return invalid("Некорректный идентификатор привычки.")
	}
	name := settings.Name
	if name == "" || strings.TrimSpace(name) != name || !utf8.ValidString(name) || utf8.RuneCountInString(name) > 60 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return invalid("Введите название привычки длиной до 60 символов.")
	}
	if settings.WeeklyTarget < 1 || settings.WeeklyTarget > 7 {
		return invalid("Выберите от 1 до 7 дней в неделю.")
	}
	if err := validateSavedDate(settings.StartDate, now); err != nil {
		return err
	}
	if settings.StartDate > now.Format(time.DateOnly) {
		return invalid("Дата начала привычки не может быть в будущем.")
	}
	return nil
}

func habitIndex(habits []Habit, id string) int {
	return slices.IndexFunc(habits, func(h Habit) bool { return h.ID == id })
}

func SetHabit(r Record, revision uint64, settings HabitSettings, now time.Time) (Record, error) {
	if r.Profile == nil {
		return Record{}, invalid("Сначала заполните профиль.")
	}
	settings.Name = strings.TrimSpace(settings.Name)
	if err := settings.validate(now); err != nil {
		return Record{}, err
	}
	i := habitIndex(r.Habits, settings.ID)
	if i >= 0 && r.Habits[i].HabitSettings == settings {
		return Clone(r), nil
	}
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	if i < 0 {
		if len(r.Habits) >= MaxHabits {
			return Record{}, ErrCapacity
		}
		if settings.StartDate < EditableFrom(now) {
			return Record{}, invalid("Новая привычка может начинаться в пределах последних 90 дней.")
		}
	} else if settings.StartDate != r.Habits[i].StartDate {
		return Record{}, invalid("Дата начала уже сохранённой привычки фиксирована.")
	}
	r = Clone(r)
	if i < 0 {
		r.Habits = append(r.Habits, Habit{HabitSettings: settings, Dates: []string{}})
	} else {
		r.Habits[i].HabitSettings = settings
	}
	r.Revision++
	return r, nil
}

// SetHabitDate accepts the intended state, so a repeated request cannot invert a check-in.
func SetHabitDate(r Record, revision uint64, id, date string, done bool, now time.Time) (Record, error) {
	i := habitIndex(r.Habits, id)
	if i < 0 {
		return Record{}, ErrNotFound
	}
	habit := r.Habits[i]
	if err := validateSavedDate(date, now); err != nil {
		return Record{}, err
	}
	if date < habit.StartDate || date > now.Format(time.DateOnly) {
		return Record{}, invalid("Выберите день между началом привычки и сегодняшней датой.")
	}
	index, exists := slices.BinarySearch(habit.Dates, date)
	if exists == done {
		return Clone(r), nil
	}
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	if habit.Archived {
		return Record{}, invalid("Для изменения отметок верните привычку из архива.")
	}
	if date < EditableFrom(now) {
		return Record{}, invalid("Изменять отметки можно за последние 90 дней.")
	}
	if done && len(habit.Dates) >= MaxHabitDates {
		return Record{}, ErrCapacity
	}
	r = Clone(r)
	dates := r.Habits[i].Dates
	if done {
		dates = slices.Insert(dates, index, date)
	} else {
		dates = slices.Delete(dates, index, index+1)
	}
	r.Habits[i].Dates = dates
	r.Revision++
	return r, nil
}

func DeleteHabit(r Record, revision uint64, id string) (Record, error) {
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	i := habitIndex(r.Habits, id)
	if i < 0 {
		return Record{}, ErrNotFound
	}
	r = Clone(r)
	r.Habits = slices.Delete(r.Habits, i, i+1)
	r.Revision++
	return r, nil
}

func validateHabits(habits []Habit, now time.Time) error {
	if len(habits) > MaxHabits {
		return ErrCapacity
	}
	seen := make(map[string]bool, len(habits))
	today := now.Format(time.DateOnly)
	for _, h := range habits {
		if err := h.HabitSettings.validate(now); err != nil {
			return err
		}
		if seen[h.ID] {
			return invalid("Идентификатор привычки повторяется в резервной копии.")
		}
		seen[h.ID] = true
		if len(h.Dates) > MaxHabitDates {
			return ErrCapacity
		}
		for i, date := range h.Dates {
			if err := validateSavedDate(date, now); err != nil {
				return err
			}
			if date < h.StartDate || date > today || i > 0 && h.Dates[i-1] >= date {
				return invalid("Даты отметок должны идти по порядку, без повторов, от начала привычки до сегодня.")
			}
		}
	}
	return nil
}
