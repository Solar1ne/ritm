package rhythm_test

import (
	"errors"
	"slices"
	"testing"

	"rhythm/internal/rhythm"
)

func TestFavoriteRecipesDesireOrderAndOwnership(t *testing.T) {
	const first, second = "oat-berry-soy-v1", "rye-hummus-tomato-v1"
	original := createTimed(t, now())
	saved, err := rhythm.SetRecipeFavorite(original, original.Revision, first, true)
	if err != nil || saved.Revision != original.Revision+1 || len(original.FavoriteRecipeIDs) != 0 {
		t.Fatalf("first save: %v, %v", saved.FavoriteRecipeIDs, err)
	}
	both, err := rhythm.SetRecipeFavorite(saved, saved.Revision, second, true)
	if err != nil || !slices.Equal(both.FavoriteRecipeIDs, []string{first, second}) {
		t.Fatalf("save order: %v, %v", both.FavoriteRecipeIDs, err)
	}
	same, err := rhythm.SetRecipeFavorite(both, original.Revision, second, true)
	if err != nil || same.Revision != both.Revision {
		t.Fatalf("retry changed revision: %v", err)
	}
	same.FavoriteRecipeIDs[0] = second
	if both.FavoriteRecipeIDs[0] != first {
		t.Fatal("retry leaked mutable favorites")
	}
	if _, err := rhythm.SetRecipeFavorite(both, saved.Revision, first, false); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("stale removal: %v", err)
	}
	left, err := rhythm.SetRecipeFavorite(both, both.Revision, first, false)
	if err != nil || !slices.Equal(left.FavoriteRecipeIDs, []string{second}) || both.FavoriteRecipeIDs[0] != first {
		t.Fatalf("remove changed previous snapshot: %v", err)
	}
	retry, err := rhythm.SetRecipeFavorite(left, both.Revision, first, false)
	if err != nil || retry.Revision != left.Revision {
		t.Fatalf("repeated removal: %v", err)
	}
}
