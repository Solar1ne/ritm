package rhythm_test

import (
	"errors"
	"reflect"
	"slices"
	"testing"

	"rhythm/internal/rhythm"
)

func TestShoppingTracksEachServingAndOnlyReviewedMeals(t *testing.T) {
	const start = "2026-10-17"
	const product = "Тыквенные семечки"
	first := mealFixture(start, "breakfast")
	outside := mealFixture("2026-10-24", "breakfast")
	saved, err := rhythm.SetMeals(createTimed(t, now()), 1, []rhythm.MealSelection{first, outside}, now())
	if err != nil {
		t.Fatal(err)
	}
	bought, err := rhythm.SetShoppingPurchased(saved, saved.Revision, start, product, true, now())
	if err != nil || bought.Revision != saved.Revision+1 || !slices.Equal(bought.MealSelections[0].PurchasedIngredients, []string{product}) ||
		len(bought.MealSelections[1].PurchasedIngredients) != 0 || len(saved.MealSelections[0].PurchasedIngredients) != 0 {
		t.Fatalf("mark lost range, ownership or quantity: %v, %+v", err, bought.MealSelections)
	}
	if retry, err := rhythm.SetShoppingPurchased(bought, saved.Revision, start, product, true, now()); err != nil || !reflect.DeepEqual(retry, bought) {
		t.Fatalf("retry advanced the revision or purchased twice: %v", err)
	}
	newMeal := mealFixture("2026-10-18", "breakfast")
	more, err := rhythm.SetMeals(bought, bought.Revision, []rhythm.MealSelection{first, newMeal}, now())
	if err != nil || !slices.Contains(more.MealSelections[0].PurchasedIngredients, product) || len(more.MealSelections[2].PurchasedIngredients) != 0 {
		t.Fatalf("an unchanged serving lost its check, or the extra serving was bought without consent: %v", err)
	}
	if _, err := rhythm.SetShoppingPurchased(more, bought.Revision, start, product, true, now()); !errors.Is(err, rhythm.ErrConflict) {
		t.Fatalf("stale confirmation marked an unseen serving: %v", err)
	}
	replacement := first
	replacement.RecipeID = "buckwheat-apple-seed-v1"
	replaced, err := rhythm.SetMeal(more, more.Revision, replacement, now())
	if err != nil || len(replaced.MealSelections[0].PurchasedIngredients) != 0 {
		t.Fatalf("replacement inherited purchases: %v", err)
	}
	unchecked, err := rhythm.SetShoppingPurchased(more, more.Revision, start, product, false, now())
	if err != nil || len(unchecked.MealSelections[0].PurchasedIngredients) != 0 || !slices.Contains(more.MealSelections[0].PurchasedIngredients, product) {
		t.Fatalf("unchecking mutated the previous snapshot: %v", err)
	}
	if _, err := rhythm.SetMeal(more, more.Revision, bought.MealSelections[0], now()); err == nil {
		t.Fatal("meal editing accepted supplied purchases")
	}
	for _, invalid := range []struct{ start, name string }{{"2026-10-40", product}, {"2026-10-30", product}, {"2026-01-01", product}, {start, "Неизвестный продукт"}} {
		if _, err := rhythm.SetShoppingPurchased(more, more.Revision, invalid.start, invalid.name, true, now()); err == nil {
			t.Fatalf("accepted invalid list %v", invalid)
		}
	}
	backup := wellnessBackup(bought)
	restored, err := rhythm.Restore(rhythm.Blank(), 0, backup, now())
	if err != nil || !reflect.DeepEqual(restored.MealSelections, bought.MealSelections) {
		t.Fatalf("restore lost purchases: %v", err)
	}
	for _, names := range [][]string{{"Не ингредиент"}, {product, product}} {
		backup.MealSelections = slices.Clone(backup.MealSelections)
		backup.MealSelections[0].PurchasedIngredients = names
		if _, err := rhythm.Restore(rhythm.Blank(), 0, backup, now()); err == nil {
			t.Fatal("invalid archive purchases accepted")
		}
	}
}
