package httpapi

import (
	"net/http"

	"rhythm/internal/rhythm"
)

func (s *Server) movementGoal(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision  *uint64              `json:"revision"`
		WeekStart string               `json:"weekStart"`
		Goal      *rhythm.MovementGoal `json:"goal"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil || input.WeekStart == "" || (r.Method == http.MethodPost) != (input.Goal != nil) {
		s.fail(w, 400, "validation", "Укажите версию и неделю. Для сохранения нужна цель.")
		return
	}
	record, err := s.repo.Update(r.Context(), id, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetMovementGoal(current, *input.Revision, input.WeekStart, input.Goal, s.now())
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, s.state(record, id))
}
