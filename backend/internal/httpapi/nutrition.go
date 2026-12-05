package httpapi

import (
	"errors"
	"net/http"
	"time"

	"rhythm/internal/nutrition"
	"rhythm/internal/rhythm"
)

func (s *Server) nutritionCatalog(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.authenticated(w, r); !ok {
		return
	}
	s.json(w, http.StatusOK, struct {
		Recipes        []nutrition.Recipe `json:"recipes"`
		Allergens      []nutrition.Option `json:"allergens"`
		Diets          []nutrition.Option `json:"diets"`
		Meals          []nutrition.Option `json:"meals"`
		Sources        []nutrition.Source `json:"sources"`
		PlateGuidance  string             `json:"plateGuidance"`
		AllergenNotice string             `json:"allergenNotice"`
		RecipeNotice   string             `json:"recipeNotice"`
	}{nutrition.Catalog(), nutrition.Allergens(), nutrition.Diets(), nutrition.Meals(), nutrition.Sources(), nutrition.PlateGuidance, nutrition.AllergenNotice, nutrition.RecipeNotice})
}

func (s *Server) saveFavoriteRecipe(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision *uint64 `json:"revision"`
		RecipeID string  `json:"recipeId"`
		Favorite *bool   `json:"favorite"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil || input.Favorite == nil {
		s.fail(w, http.StatusBadRequest, "validation", "Укажите revision и состояние избранного.")
		return
	}
	updated, err := s.repo.Update(r.Context(), owner, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetRecipeFavorite(current, *input.Revision, input.RecipeID, *input.Favorite)
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, s.state(updated, owner))
}

func (s *Server) nutritionPreview(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.authenticated(w, r); !ok {
		return
	}
	var input struct {
		StartDate string             `json:"startDate"`
		Filters   *nutrition.Filters `json:"filters"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Filters == nil {
		s.fail(w, http.StatusBadRequest, "validation", "Нужны startDate и filters; пустой объект filters оставляет все варианты.")
		return
	}
	now := s.now()
	date, err := time.ParseInLocation(time.DateOnly, input.StartDate, s.location)
	if err != nil || input.StartDate < now.Format(time.DateOnly) || input.StartDate > now.AddDate(0, 0, 8).Format(time.DateOnly) || date.Year() < 1970 {
		s.fail(w, http.StatusBadRequest, "validation", "Начало меню — от сегодняшней даты до восьми дней вперёд.")
		return
	}
	selections, err := nutrition.SuggestWeek(input.StartDate, *input.Filters)
	if err != nil {
		status, code := http.StatusBadRequest, "validation"
		if errors.Is(err, nutrition.ErrNoCandidates) {
			status, code = http.StatusUnprocessableEntity, "no_recipes"
		}
		s.fail(w, status, code, err.Error())
		return
	}
	ids := make([]string, len(selections))
	for i, selection := range selections {
		ids[i] = selection.RecipeID
	}
	shopping, err := nutrition.ShoppingList(ids)
	if err != nil {
		// IDs here came exclusively from the fixed catalogue; a failure is an
		// internal contract violation, not a reason to save a partial menu.
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, struct {
		Selections   []nutrition.Selection    `json:"selections"`
		ShoppingList []nutrition.ShoppingItem `json:"shoppingList"`
	}{selections, shopping})
}

func (s *Server) saveShopping(w http.ResponseWriter, r *http.Request) {
	owner, ok := s.authenticated(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision   *uint64 `json:"revision"`
		StartDate  string  `json:"startDate"`
		Ingredient string  `json:"ingredient"`
		Purchased  *bool   `json:"purchased"`
	}
	if !s.decode(w, r, &input) {
		return
	}
	if input.Revision == nil || input.Purchased == nil {
		s.fail(w, http.StatusBadRequest, "validation", "Нужны revision и состояние покупки.")
		return
	}
	updated, err := s.repo.Update(r.Context(), owner, func(current rhythm.Record) (rhythm.Record, error) {
		return rhythm.SetShoppingPurchased(current, *input.Revision, input.StartDate, input.Ingredient, *input.Purchased, s.now())
	})
	if err != nil {
		s.failure(w, r, err)
		return
	}
	s.json(w, http.StatusOK, s.state(updated, owner))
}
