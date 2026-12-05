package httpapi

import (
	"reflect"
	"testing"

	"rhythm/internal/rhythm"
)

func TestMovementGoalPersistenceExportAndRestore(t *testing.T) {
	s, _ := setup(t, "")
	source, destination := guest(t, s), guest(t, s)
	initial := saveProfile(t, s, source, 0)
	body := map[string]any{"revision": initial.Revision, "weekStart": initial.CurrentWeekStart}
	const path = "/api/movement-goal"
	requireState(t, request(t, s, "POST", path, body, source), 400)
	body["goal"] = rhythm.MovementGoal{Metric: "minutes", Target: 100}
	requireState(t, request(t, s, "DELETE", path, body, source), 400)
	requireState(t, request(t, s, "POST", path, body, nil), 401)
	saved := requireState(t, request(t, s, "POST", path, body, source), 200)
	if len(saved.MovementProgress) != 4 || saved.MovementProgress[0].Goal.Target != 100 || len(saved.MovementGoals) != 1 {
		t.Fatalf("goal missing from projection: %+v", saved.MovementProgress)
	}
	loaded := requireState(t, request(t, s, "GET", "/api/state", nil, source), 200)
	if !reflect.DeepEqual(saved.MovementGoals, loaded.MovementGoals) {
		t.Fatal("goal did not survive fresh read")
	}
	export := requireState(t, request(t, s, "GET", "/api/export", nil, source), 200)
	export.MovementProgress[0].Actual = 100 // derived values in a backup are untrusted
	restored := requireState(t, request(t, s, "POST", "/api/restore", map[string]any{"revision": 0, "backup": export}, destination), 200)
	if !reflect.DeepEqual(restored.MovementGoals, saved.MovementGoals) || !reflect.DeepEqual(restored.MovementProgress, saved.MovementProgress) {
		t.Fatal("restore lost goals or trusted derived progress")
	}
	delete(body, "goal")
	body["revision"] = saved.Revision
	cleared := requireState(t, request(t, s, "DELETE", path, body, source), 200)
	if len(cleared.MovementGoals) != 0 || cleared.MovementProgress[0].Goal != nil {
		t.Fatal("same-week create + clear should leave no period")
	}
	destinationState := requireState(t, request(t, s, "GET", "/api/state", nil, destination), 200)
	if !reflect.DeepEqual(restored.MovementGoals, destinationState.MovementGoals) {
		t.Fatal("another account's clear changed this goal")
	}
}
