package httpapi

import (
	"net/http"

	"rhythm/internal/rhythm"
)

func (s *Server) habits(w http.ResponseWriter, r *http.Request) {
	principal, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var revision *uint64
	var change func(rhythm.Record) (rhythm.Record, error)
	switch {
	case r.Method == http.MethodDelete:
		var cmd struct {
			Revision *uint64 `json:"revision"`
			ID       string  `json:"id"`
		}
		if !s.decode(w, r, &cmd) {
			return
		}
		revision = cmd.Revision
		if cmd.ID != "" {
			change = func(record rhythm.Record) (rhythm.Record, error) {
				return rhythm.DeleteHabit(record, *revision, cmd.ID)
			}
		}
	case r.URL.Path == "/api/habits/check":
		var cmd struct {
			Revision *uint64 `json:"revision"`
			ID       string  `json:"id"`
			Date     string  `json:"date"`
			Done     *bool   `json:"done"`
		}
		if !s.decode(w, r, &cmd) {
			return
		}
		revision = cmd.Revision
		if cmd.ID != "" && cmd.Date != "" && cmd.Done != nil {
			change = func(record rhythm.Record) (rhythm.Record, error) {
				return rhythm.SetHabitDate(record, *revision, cmd.ID, cmd.Date, *cmd.Done, s.now())
			}
		}
	default:
		var cmd struct {
			Revision *uint64               `json:"revision"`
			Habit    *rhythm.HabitSettings `json:"habit"`
		}
		if !s.decode(w, r, &cmd) {
			return
		}
		revision = cmd.Revision
		if cmd.Habit != nil {
			change = func(record rhythm.Record) (rhythm.Record, error) {
				return rhythm.SetHabit(record, *revision, *cmd.Habit, s.now())
			}
		}
	}
	if revision == nil || change == nil {
		s.fail(w, http.StatusBadRequest, "validation", "Передайте версию данных и параметры привычки.")
		return
	}
	updated, err := s.repo.Update(r.Context(), principal, change)
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, s.state(updated, principal))
}
