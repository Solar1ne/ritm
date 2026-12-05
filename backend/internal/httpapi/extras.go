package httpapi

import (
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"rhythm/internal/calendar"
	"rhythm/internal/rhythm"
)

func (s *Server) serveExtras(w http.ResponseWriter, r *http.Request) bool {
	switch r.Method + " " + r.URL.Path {
	case "POST /api/import/preview":
		s.previewImport(w, r)
	case "POST /api/import":
		s.submitImport(w, r)
	case "POST /api/workouts":
		s.addWorkout(w, r)
	case "DELETE /api/workouts":
		s.deleteWorkout(w, r)
	case "POST /api/movement-goal", "DELETE /api/movement-goal":
		s.movementGoal(w, r)
	case "POST /api/reminders":
		s.reminder(w, r)
	case "GET /api/calendar":
		s.calendar(w, r)
	case "POST /api/assistant":
		s.answer(w, r)
	case "GET /api/ai/context":
		s.aiContext(w, r)
	case "POST /api/ai/respond":
		s.aiRespond(w, r)
	case "POST /api/sessions/variants":
		s.sessionVariant(w, r, true, false)
	case "POST /api/sessions/variant":
		s.sessionVariant(w, r, false, false)
	case "DELETE /api/sessions/variant":
		s.sessionVariant(w, r, false, true)
	case "POST /api/habits", "DELETE /api/habits", "POST /api/habits/check":
		s.habits(w, r)
	case "POST /api/hrv":
		s.saveHRV(w, r)
	case "DELETE /api/hrv":
		s.deleteMeasurement(w, r, true)
	case "POST /api/body":
		s.saveBody(w, r)
	case "DELETE /api/body":
		s.deleteMeasurement(w, r, false)
	case "POST /api/meals":
		s.saveMeals(w, r, false)
	case "POST /api/meals/batch":
		s.saveMeals(w, r, true)
	case "DELETE /api/meals":
		s.deleteMeal(w, r)
	case "PUT /api/nutrition/shopping":
		s.saveShopping(w, r)
	case "PUT /api/nutrition/favorite":
		s.saveFavoriteRecipe(w, r)
	case "GET /api/nutrition/catalog":
		s.nutritionCatalog(w, r)
	case "POST /api/nutrition/preview":
		s.nutritionPreview(w, r)
	default:
		if r.Method == http.MethodGet && (r.URL.Path == importJobsPath || strings.HasPrefix(r.URL.Path, importJobsPath+"/")) {
			s.readImportJobs(w, r)
			return true
		}
		return false
	}
	return true
}

func (s *Server) addWorkout(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision *uint64              `json:"revision"`
		Workout  rhythm.ManualWorkout `json:"workout"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil {
		s.fail(w, 400, "validation", "Нужно передать revision.")
		return
	}
	now := s.now()
	record, err := s.repo.Update(r.Context(), id, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.AddManualWorkout(current, *input.Revision, input.Workout, now)
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, 200, s.state(record, id))
}

func (s *Server) deleteWorkout(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision *uint64 `json:"revision"`
		ID       string  `json:"id"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil || input.ID == "" {
		s.fail(w, 400, "validation", "Нужны revision и id.")
		return
	}
	record, err := s.repo.Update(r.Context(), id, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.DeleteWorkout(current, *input.Revision, input.ID)
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, 200, s.state(record, id))
}

func (s *Server) reminder(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision *uint64                  `json:"revision"`
		Reminder *rhythm.ReminderSettings `json:"reminder"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil || input.Reminder == nil {
		s.fail(w, 400, "validation", "Нужны revision и reminder.")
		return
	}
	record, err := s.repo.Update(r.Context(), id, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetReminder(current, *input.Revision, *input.Reminder)
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, 200, s.state(record, id))
}

func (s *Server) calendar(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	record, err := s.repo.Read(r.Context(), id)
	if err != nil {
		s.failure(w, r, err)
		return
	}
	weekStart := r.URL.Query().Get("weekStart")
	if weekStart == "" {
		weekStart = rhythm.WeekStart(s.now()).Format(time.DateOnly)
	}
	view, err := rhythm.Week(record, weekStart, s.now())
	if err != nil {
		s.failure(w, r, err)
		return
	}
	var sessions []calendar.Session
	for _, session := range view.Plan.Sessions {
		if !session.DetailsKnown {
			continue
		}
		sessions = append(sessions, calendar.Session{ID: session.ID, Date: session.Date, Title: session.Title, Minutes: session.Minutes, Description: "Ритм · занятие из сохранённого плана. После занятия отметьте результат в приложении."})
	}
	if len(sessions) == 0 {
		s.fail(w, 400, "validation", "В этой неделе нет занятий с сохранённой длительностью.")
		return
	}
	clock := record.Reminder.Time
	if clock == "" {
		clock = "18:00"
	}
	parsed, err := time.Parse("15:04", clock)
	if err != nil {
		s.fail(w, 400, "validation", "Сначала сохраните время в настройках напоминаний.")
		return
	}
	var alarm *time.Duration
	if record.Reminder.Enabled {
		duration := time.Duration(record.Reminder.BeforeMinutes) * time.Minute
		alarm = &duration
	}
	namespace := hex.EncodeToString(mac(s.secret, "calendar:"+id))
	content, err := calendar.Export(sessions, calendar.Options{Location: s.location, Hour: parsed.Hour(), Minute: parsed.Minute(), ReminderBefore: alarm, CalendarName: "Ритм · план недели", UIDNamespace: namespace, GeneratedAt: s.now(), Sequence: record.Revision})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="rhythm-`+weekStart+`.ics"`)
	w.Header().Set("Content-Length", strconv.Itoa(len(content)))
	if _, err := w.Write(content); err != nil {
		s.logger.Warn("response interrupted", "kind", "calendar_write")
	}
}
