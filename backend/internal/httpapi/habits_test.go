package httpapi

import (
	"testing"

	"rhythm/internal/rhythm"
)

func TestHabitRoutesPersistIsolateExportAndRestore(t *testing.T) {
	s, _ := setupAccounts(t)
	user := guest(t, s)
	other := guest(t, s)
	record := saveProfile(t, s, user, 0)
	habit := rhythm.HabitSettings{ID: "evening", Name: "Вечерняя прогулка", WeeklyTarget: 3, StartDate: record.Today}
	save := func(path string, body any) state {
		return requireState(t, request(t, s, "POST", path, body, user), 200)
	}
	record = save("/api/habits", map[string]any{"revision": record.Revision, "habit": habit})
	if len(record.Habits) != 1 || record.Habits[0].WeeklyTarget != 3 {
		t.Fatal("habit not saved")
	}
	bad := request(t, s, "POST", "/api/habits/check", map[string]any{"revision": record.Revision, "id": habit.ID, "date": record.Today}, user)
	if bad.Code != 400 {
		t.Fatal("missing desired state accepted", bad.Code)
	}
	record = save("/api/habits/check", map[string]any{"revision": record.Revision, "id": habit.ID, "date": record.Today, "done": true})
	// A guest can carry the tracker into an account and reopen it on another device.
	account, _, _ := registerAccount(t, s, "habit-owner", user, record.Revision)
	if len(account.Habits) != 1 || len(account.Habits[0].Dates) != 1 {
		t.Fatal("registration lost habit history")
	}
	record, user = loginAccount(t, s, "habit-owner", accountPassword)
	export := requireState(t, request(t, s, "GET", "/api/export", nil, user), 200)
	if export.Habits[0].Dates[0] != record.Today {
		t.Fatal("export lost mark")
	}
	isolated := requireState(t, request(t, s, "GET", "/api/state", nil, other), 200)
	if len(isolated.Habits) > 0 {
		t.Fatal("habit visible in another account")
	}
	restored := requireState(t, request(t, s, "POST", "/api/restore", map[string]any{"revision": isolated.Revision, "backup": export}, other), 200)
	if len(restored.Habits) != 1 || len(restored.Habits[0].Dates) != 1 || restored.Habits[0].Dates[0] != record.Today {
		t.Fatal("restore lost habits")
	}
	deleted := requireState(t, request(t, s, "DELETE", "/api/habits", map[string]any{"revision": record.Revision, "id": habit.ID}, user), 200)
	if len(deleted.Habits) != 0 {
		t.Fatal("delete failed")
	}
}
