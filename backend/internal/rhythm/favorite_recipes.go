package rhythm

import (
	"slices"

	"rhythm/internal/nutrition"
)

// SetRecipeFavorite records the desired state, preserving the order recipes were saved.
func SetRecipeFavorite(r Record, revision uint64, recipeID string, favorite bool) (Record, error) {
	if r.Profile == nil {
		return Record{}, invalid("Сначала заполните профиль.")
	}
	if !nutrition.ValidRecipeID(recipeID) {
		return Record{}, invalid("Выберите рецепт из каталога.")
	}
	index := slices.Index(r.FavoriteRecipeIDs, recipeID)
	if (index >= 0) == favorite {
		return Clone(r), nil
	}
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	r = Clone(r)
	if favorite {
		r.FavoriteRecipeIDs = append(r.FavoriteRecipeIDs, recipeID)
	} else {
		r.FavoriteRecipeIDs = slices.Delete(r.FavoriteRecipeIDs, index, index+1)
	}
	r.Revision++
	return r, nil
}

// ValidateFavoriteRecipes checks recipe references at the archive and storage boundaries.
func (r Record) ValidateFavoriteRecipes() error {
	if len(r.FavoriteRecipeIDs) == 0 {
		return nil
	}
	if r.Profile == nil {
		return invalid("Избранные рецепты доступны после создания профиля.")
	}
	seen := map[string]bool{}
	for _, id := range r.FavoriteRecipeIDs {
		if seen[id] || !nutrition.ValidRecipeID(id) {
			return invalid("В избранном должны быть уникальные рецепты из каталога.")
		}
		seen[id] = true
	}
	return nil
}
