package rhythm

import (
	"slices"
	"time"

	"rhythm/internal/nutrition"
)

// SetShoppingPurchased applies the desired state to the portions in the reviewed
// seven-day menu. An additional serving in another meal starts unpurchased.
func SetShoppingPurchased(r Record, revision uint64, start, ingredient string, purchased bool, now time.Time) (Record, error) {
	if r.Profile == nil {
		return Record{}, invalid("Сначала заполните профиль.")
	}
	date, err := time.Parse(time.DateOnly, start)
	if err != nil || start < EditableFrom(now) || start > now.AddDate(0, 0, 8).Format(time.DateOnly) {
		return Record{}, invalid("Выберите доступный период меню.")
	}
	if ingredient == "" || len(ingredient) > 256 {
		return Record{}, invalid("Выберите продукт из сохранённого меню.")
	}
	end := date.AddDate(0, 0, 6).Format(time.DateOnly)
	var changes []int
	found := false
	for i, meal := range r.MealSelections {
		if meal.Date < start || meal.Date > end || !nutrition.HasIngredient(meal.RecipeID, ingredient) {
			continue
		}
		found = true
		if slices.Contains(meal.PurchasedIngredients, ingredient) != purchased {
			changes = append(changes, i)
		}
	}
	if found && len(changes) == 0 {
		return Clone(r), nil
	}
	if revision != r.Revision {
		return Record{}, ErrConflict
	}
	if !found {
		return Record{}, invalid("Этого продукта нет в выбранном меню.")
	}
	r = Clone(r)
	for _, index := range changes {
		meal := &r.MealSelections[index]
		if purchased {
			meal.PurchasedIngredients = append(meal.PurchasedIngredients, ingredient)
		} else {
			i := slices.Index(meal.PurchasedIngredients, ingredient)
			meal.PurchasedIngredients = slices.Delete(meal.PurchasedIngredients, i, i+1)
		}
	}
	r.Revision++
	return r, nil
}

func validatePurchases(meal MealSelection) error {
	if len(meal.PurchasedIngredients) == 0 {
		return nil
	}
	recipe, ok := nutrition.Find(meal.RecipeID)
	if !ok || len(meal.PurchasedIngredients) > len(recipe.Ingredients) {
		return invalid("Отметки покупок не соответствуют сохранённому рецепту.")
	}
	available := make(map[string]bool, len(recipe.Ingredients))
	for _, item := range recipe.Ingredients {
		available[item.Name] = true
	}
	for _, name := range meal.PurchasedIngredients {
		if !available[name] {
			return invalid("Продукт в списке покупок отсутствует или повторяется.")
		}
		delete(available, name)
	}
	return nil
}
