package httpapi

import (
	"encoding/json"
	"slices"
	"testing"

	"rhythm/internal/filestore"
)

func TestFavoriteRecipesHTTPPersistenceAndBackup(t *testing.T) {
	s, dir := setup(t, "")
	const path, recipe = "/api/nutrition/favorite", "oat-berry-soy-v1"
	owner, other := guest(t, s), guest(t, s)
	edit := func(revision uint64, want bool, status int) state {
		t.Helper()
		return requireState(t, request(t, s, "PUT", path, map[string]any{
			"revision": revision, "recipeId": recipe, "favorite": want,
		}, owner), status)
	}
	edit(0, true, 400)
	start := saveProfile(t, s, owner, 0)
	for _, bad := range []map[string]any{
		{"recipeId": recipe, "favorite": true},
		{"revision": start.Revision, "recipeId": recipe},
		{"revision": start.Revision, "recipeId": recipe, "favorite": nil},
		{"revision": start.Revision, "favorite": true},
		{"revision": start.Revision, "recipeId": "unknown", "favorite": false},
	} {
		requireState(t, request(t, s, "PUT", path, bad, owner), 400)
	}
	first := edit(start.Revision, true, 200)
	retry := edit(start.Revision, true, 200)
	if !slices.Equal(first.FavoriteRecipeIDs, []string{recipe}) || first.Revision != start.Revision+1 || retry.Revision != first.Revision {
		t.Fatal("favorite or idempotent response missing")
	}
	edit(start.Revision, false, 409)
	empty := requireState(t, request(t, s, "GET", "/api/state", nil, other), 200)
	if empty.FavoriteRecipeIDs == nil || len(empty.FavoriteRecipeIDs) != 0 {
		t.Fatal("expected a private empty array")
	}
	reopened, err := filestore.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	s, _ = setup(t, "", func(c *Config) { c.Repository = reopened })
	export := request(t, s, "GET", "/api/export", nil, owner)
	snapshot := requireState(t, export, 200)
	if !slices.Equal(snapshot.FavoriteRecipeIDs, first.FavoriteRecipeIDs) {
		t.Fatal("favorites lost on restart or export")
	}
	for _, invalid := range [][]string{{recipe, recipe}, {"unknown"}} {
		bad := snapshot
		bad.FavoriteRecipeIDs = invalid
		requireState(t, request(t, s, "POST", "/api/restore", map[string]any{"revision": 0, "backup": bad}, other), 400)
	}
	copy := requireState(t, request(t, s, "POST", "/api/restore", map[string]any{"revision": 0, "backup": snapshot}, other), 200)
	if !slices.Equal(copy.FavoriteRecipeIDs, []string{recipe}) || copy.SessionBinding == first.SessionBinding {
		t.Fatal("restored favorites were not scoped to destination")
	}
	reset := requireState(t, request(t, s, "DELETE", "/api/data", map[string]any{"revision": first.Revision}, owner), 200)
	if reset.FavoriteRecipeIDs == nil || len(reset.FavoriteRecipeIDs) != 0 {
		t.Fatal("reset did not clear favorites")
	}
	var legacy map[string]json.RawMessage
	if err := json.Unmarshal(export.Body.Bytes(), &legacy); err != nil {
		t.Fatal(err)
	}
	delete(legacy, "favoriteRecipeIds")
	old := requireState(t, request(t, s, "POST", "/api/restore", map[string]any{"revision": reset.Revision, "backup": legacy}, owner), 200)
	if old.FavoriteRecipeIDs == nil || len(old.FavoriteRecipeIDs) != 0 || old.Profile == nil {
		t.Fatal("legacy V2 backup did not restore with empty favorites")
	}
}
