package httpapi_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/dietnow/backend/internal/httpapi"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/openfoodfacts"
)

// fakeProducts stands in for Open Food Facts.
type fakeProducts struct {
	foods map[string]models.Food
	err   error
	calls int
}

func (f *fakeProducts) Lookup(_ context.Context, code string) (models.Food, error) {
	f.calls++
	if f.err != nil {
		return models.Food{}, f.err
	}
	food, ok := f.foods[code]
	if !ok {
		return models.Food{}, openfoodfacts.ErrNotFound
	}
	food.Barcode = &code
	return food, nil
}

func setupBarcodes(t *testing.T, foods map[string]models.Food) (*env, *fakeProducts) {
	fake := &fakeProducts{foods: foods}
	e := setup(t, func(d *httpapi.Deps) { d.Products = fake })
	clean := func() {
		for code := range foods {
			e.db.Unscoped().Where("barcode = ?", code).Delete(&models.Food{})
		}
	}
	clean()
	t.Cleanup(clean)
	return e, fake
}

func proteinBar() models.Food {
	return models.Food{Name: "Test protein bar", Brand: "Acme", ServingG: 60, ServingUnit: "bar", NovaGroup: 4, AddedSugarG: 9,
		Nutrition: models.Macros{CaloriesKcal: 358, ProteinG: 33, CarbsG: 27, FatG: 10}, Micros: models.Micros{SugarG: 10}}
}

const barCode = "2000000000015"

func TestBarcodeProductCanBeLoggedAndSaved(t *testing.T) {
	e, fake := setupBarcodes(t, map[string]models.Food{barCode: proteinBar()})
	c := e.newClient()
	c.register(e.uniqueEmail("barcode"))

	res, body := c.do("GET", "/api/foods/barcode/"+barCode, nil)
	expectStatus(t, res, http.StatusOK, body)
	food := body["food"].(map[string]any)
	if food["name"] != "Test protein bar" || food["barcode"] != barCode || food["favorite"] != false ||
		num(food, "nutrition", "proteinG") != 33 || num(food, "servingG") != 60 || food["servingUnit"] != "bar" {
		t.Fatalf("food = %v", food)
	}
	if num(food, "longevityScore") != 41 {
		t.Errorf("score = %v", food["longevityScore"])
	}
	negative := ""
	for _, tag := range food["tags"].([]any) {
		if m := tag.(map[string]any); m["kind"] == "negative" {
			negative += m["label"].(string) + ";"
		}
	}
	if negative != "processed;added sugars;" {
		t.Errorf("negative tags = %q", negative)
	}

	const day = "2026-11-10"
	for i, meal := range []string{"breakfast", "lunch", "dinner", "snack"} {
		c.logMeal(day, meal, food["id"], 60)
		summary := c.summary(day)
		if got := mealSubtotal(summary, meal); !near(got, 214.8) {
			t.Errorf("%s = %v kcal", meal, got)
		}
		if got := num(summary, "consumed", "caloriesKcal"); !near(got, 214.8*float64(i+1)) {
			t.Errorf("day total after %s = %v", meal, got)
		}
	}

	res, body = c.do("PUT", fmt.Sprintf("/api/favorites/foods/%.0f", food["id"]), nil)
	expectStatus(t, res, http.StatusOK, body)
	res, body = c.do("GET", "/api/foods/barcode/"+barCode, nil)
	expectStatus(t, res, http.StatusOK, body)
	again := body["food"].(map[string]any)
	if again["id"] != food["id"] || again["favorite"] != true {
		t.Errorf("rescan = %v", again)
	}
	if fake.calls != 1 {
		t.Errorf("a recently scanned product was fetched %d times", fake.calls)
	}
}

func TestBarcodeUsesCuratedScore(t *testing.T) {
	const code = "2000000000022"
	e, _ := setupBarcodes(t, map[string]models.Food{code: {Name: "Extra virgin olive oil",
		Nutrition: models.Macros{CaloriesKcal: 884, FatG: 100}}})
	c := e.newClient()
	c.register(e.uniqueEmail("barcode-curated"))
	res, body := c.do("GET", "/api/foods/barcode/"+code, nil)
	expectStatus(t, res, http.StatusOK, body)
	if got := num(body, "food", "longevityScore"); got != 92 {
		t.Errorf("score = %v, want the curated 92", got)
	}
}

func TestBarcodeRefreshesOldProducts(t *testing.T) {
	e, fake := setupBarcodes(t, map[string]models.Food{barCode: proteinBar()})
	c := e.newClient()
	c.register(e.uniqueEmail("barcode-refresh"))
	path := "/api/foods/barcode/" + barCode
	res, first := c.do("GET", path, nil)
	expectStatus(t, res, http.StatusOK, first)
	age := func() {
		e.db.Model(&models.Food{}).Where("barcode = ?", barCode).UpdateColumn("updated_at", time.Now().AddDate(0, -2, 0))
	}

	age()
	fake.err = errors.New("offline")
	res, body := c.do("GET", path, nil)
	expectStatus(t, res, http.StatusOK, body)

	changed := proteinBar()
	changed.Name, changed.NovaGroup = "Test bar, new recipe", 1
	fake.err, fake.foods[barCode] = nil, changed
	res, body = c.do("GET", path, nil)
	expectStatus(t, res, http.StatusOK, body)
	food := body["food"].(map[string]any)
	if food["name"] != "Test bar, new recipe" || food["id"] != first["food"].(map[string]any)["id"] || num(food, "longevityScore") != 51 {
		t.Errorf("refreshed = %v", food)
	}
}

func TestBarcodeErrors(t *testing.T) {
	e, fake := setupBarcodes(t, map[string]models.Food{})
	anon, c := e.newClient(), e.newClient()
	c.register(e.uniqueEmail("barcode-errors"))

	res, body := anon.do("GET", "/api/foods/barcode/"+barCode, nil)
	expectStatus(t, res, http.StatusUnauthorized, body)

	check := func(path string, status int, code string) {
		t.Helper()
		res, body := c.do("GET", path, nil)
		expectStatus(t, res, status, body)
		if errorCode(body) != code {
			t.Errorf("code = %q, want %q", errorCode(body), code)
		}
	}
	check("/api/foods/barcode/123", http.StatusBadRequest, "validation_failed")
	if fake.calls != 0 {
		t.Error("an invalid barcode reached Open Food Facts")
	}
	check("/api/foods/barcode/"+barCode, http.StatusNotFound, "product_not_found")
	fake.err = openfoodfacts.ErrNoNutrition
	check("/api/foods/barcode/"+barCode, http.StatusNotFound, "product_no_nutrition")
	fake.err = errors.New("timeout")
	check("/api/foods/barcode/"+barCode, http.StatusBadGateway, "barcode_lookup_failed")
}
