package httpapi

import (
	"errors"
	"net/http"
	"strings"

	"rhythm/internal/social"
)

func (s *Server) friendMap(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	if !strings.HasPrefix(owner, "u_") && !strings.HasPrefix(owner, "t_") {
		s.fail(w, http.StatusForbidden, "social_account_required", "Войдите в аккаунт или откройте дневник через Telegram, чтобы добавить друзей.")
		return
	}
	if s.social == nil {
		s.fail(w, http.StatusServiceUnavailable, "social_unavailable", "Карта друзей временно недоступна.")
		return
	}

	var view social.State
	var err error
	if r.Method == http.MethodGet {
		view, err = s.social.SocialState(r.Context(), owner, s.now())
	} else {
		var input struct {
			social.Action
			Place *struct {
				ID   string   `json:"id"`
				Name string   `json:"name"`
				Lat  *float64 `json:"lat"`
				Lon  *float64 `json:"lon"`
			} `json:"place"`
			Minutes *int `json:"minutes"`
		}
		if !s.decodeLimit(w, r, &input, 4*1024) {
			return
		}
		// JSON distinguishes an omitted coordinate from a real position on the
		// Equator or the prime meridian. The domain owns remaining invariants.
		if p := input.Place; p != nil {
			if p.Lat == nil || p.Lon == nil {
				s.socialFailure(w, r, social.ErrInvalid)
				return
			}
			input.Action.Place = &social.Place{ID: p.ID, Name: p.Name, Lat: *p.Lat, Lon: *p.Lon}
		}
		if input.Minutes != nil {
			if *input.Minutes < 1 {
				s.socialFailure(w, r, social.ErrInvalid)
				return
			}
			input.Action.Minutes = *input.Minutes
		}
		view, err = s.social.SocialAction(r.Context(), owner, input.Action, s.now())
	}
	if err != nil {
		s.socialFailure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, view)
}

func (s *Server) socialFailure(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, social.ErrInvalid):
		s.fail(w, http.StatusBadRequest, "social_invalid", "Проверьте параметры действия, координаты и выбранное время.")
	case errors.Is(err, social.ErrNotFound):
		s.fail(w, http.StatusNotFound, "social_not_found", "Код, друг или приглашение больше недоступны.")
	case errors.Is(err, social.ErrConflict):
		s.fail(w, http.StatusConflict, "social_conflict", "Состояние уже изменилось. Обновите карту друзей.")
	case errors.Is(err, social.ErrCapacity):
		s.fail(w, http.StatusTooManyRequests, "social_limit", "Достигнут лимит. Проверьте уже добавленных друзей и приглашения.")
	default:
		s.failure(w, r, err)
	}
}
