package httpapi_test

// Longevity food scores (#59) through the HTTP API, against the seeded catalog.

import (
	"fmt"
	"math"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/dietnow/backend/internal/database"
	"github.com/dietnow/backend/internal/models"
)

func (e *env) seededFoodID(name string) uint {
	e.t.Helper()
	var f models.Food
	if err := e.db.Where("name = ? AND owner_user_id IS NULL", name).First(&f).Error; err != nil {
		e.t.Fatalf("seeded food %q: %v", name, err)
	}
	return f.ID
}

// privateFood creates a food owned by userID and removes it after the test.
func (e *env) privateFood(userID uint, name string, n models.Macros) models.Food {
	e.t.Helper()
	f := models.Food{Name: fmt.Sprintf("%s %d", name, time.Now().UnixNano()), OwnerUserID: &userID, Nutrition: n}
	if err := e.db.Create(&f).Error; err != nil {
		e.t.Fatal(err)
	}
	e.t.Cleanup(func() { e.db.Unscoped().Delete(&models.Food{}, f.ID) })
	return f
}

func pointsOf(body map[string]any) []float64 {
	var out []float64
	for _, c := range body["components"].([]any) {
		out = append(out, c.(map[string]any)["points"].(float64))
	}
	return out
}

func tagsOf(body map[string]any) []string {
	var out []string
	for _, tag := range body["tags"].([]any) {
		m := tag.(map[string]any)
		out = append(out, fmt.Sprint(m["label"], ":", m["kind"]))
	}
	return out
}

func TestFoodScoreEVOOCuratedBreakdown(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("score-evoo"))
	id := e.seededFoodID("Extra Virgin Olive Oil")

	res, body := c.do("GET", fmt.Sprintf("/api/foods/%d/score", id), nil)
	expectStatus(t, res, http.StatusOK, body)
	if body["foodId"] != float64(id) || body["name"] != "Extra Virgin Olive Oil" || body["score"] != 92.0 ||
		body["tier"] != "green" || body["source"] != "curated" || body["key"] != "evoo" {
		t.Errorf("body = %v", body)
	}
	labels := []string{}
	for _, comp := range body["components"].([]any) {
		labels = append(labels, comp.(map[string]any)["label"].(string))
	}
	wantLabels := []string{
		"Healthy fat profile — 73% monounsaturated (oleic acid)",
		"Polyphenols (oleocanthal) — anti-inflammatory",
		"Vitamin E & K — antioxidant protection",
	}
	if !reflect.DeepEqual(labels, wantLabels) || !reflect.DeepEqual(pointsOf(body), []float64{48, 26, 18}) {
		t.Errorf("components = %v", body["components"])
	}
	if !reflect.DeepEqual(tagsOf(body), []string{"healthy fats:positive", "polyphenols:positive"}) {
		t.Errorf("tags = %v", body["tags"])
	}
	if !strings.HasPrefix(body["note"].(string), "Oleocanthal, a key polyphenol in EVOO") {
		t.Errorf("note = %v", body["note"])
	}
	want := map[string]any{"key": "potato-chips-fried", "name": "Potato chips, fried", "score": 12.0, "tier": "red"}
	if !reflect.DeepEqual(body["comparison"], want) {
		t.Errorf("comparison = %v", body["comparison"])
	}
}

func TestFoodScoreChipsNegativeTag(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("score-chips"))
	res, body := c.do("GET", fmt.Sprintf("/api/foods/%d/score", e.seededFoodID("Potato chips, fried")), nil)
	expectStatus(t, res, http.StatusOK, body)
	if body["score"] != 12.0 || body["tier"] != "red" || !reflect.DeepEqual(pointsOf(body), []float64{30, -10, -8}) {
		t.Errorf("body = %v", body)
	}
	if !reflect.DeepEqual(tagsOf(body), []string{"fried:negative", "ultra-processed:negative"}) {
		t.Errorf("tags = %v", body["tags"])
	}
}

func TestFoodScorePrivateFoodIsEstimated(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	uid := c.register(e.uniqueEmail("score-private"))
	f := e.privateFood(uid, "Extra virgin olive oil", models.Macros{CaloriesKcal: 884, FatG: 100})
	f.Name = "Extra virgin olive oil"
	if err := e.db.Save(&f).Error; err != nil {
		t.Fatal(err)
	}

	res, body := c.do("GET", fmt.Sprintf("/api/foods/%d/score", f.ID), nil)
	expectStatus(t, res, http.StatusOK, body)
	if body["source"] != "estimated" {
		t.Errorf("body = %v", body)
	}
	if cmp, _ := body["comparison"].(map[string]any); cmp["key"] != "potato-chips-fried" {
		t.Errorf("comparison = %v", body["comparison"])
	}
	if _, has := body["key"]; has {
		t.Errorf("estimated score has a key: %v", body)
	}
	if _, ok := body["components"].([]any); !ok {
		t.Errorf("components = %v", body["components"])
	}
	if _, ok := body["tags"].([]any); !ok {
		t.Errorf("tags = %v", body["tags"])
	}
}

func TestFoodScoreVisibilityAndBadIDs(t *testing.T) {
	e := setup(t)
	alice, bob := e.newClient(), e.newClient()
	aliceID := alice.register(e.uniqueEmail("score-vis-a"))
	bob.register(e.uniqueEmail("score-vis-b"))
	secret := e.privateFood(aliceID, "Alice secret bar", models.Macros{CaloriesKcal: 300})
	gone := e.privateFood(aliceID, "Alice deleted bar", models.Macros{CaloriesKcal: 300})
	if err := e.db.Delete(&models.Food{}, gone.ID).Error; err != nil {
		t.Fatal(err)
	}
	evoo := e.seededFoodID("Extra Virgin Olive Oil")

	for _, path := range []string{
		fmt.Sprintf("/api/foods/%d/score", secret.ID),
		"/api/foods/abc/score", "/api/foods/0/score", "/api/foods/99999999999999999999/score",
		"/api/foods/999999999/score",
	} {
		res, body := bob.do("GET", path, nil)
		expectStatus(t, res, http.StatusNotFound, body)
		if errorCode(body) != "food_not_found" {
			t.Errorf("%s: %v", path, body)
		}
	}
	res, body := alice.do("GET", fmt.Sprintf("/api/foods/%d/score", gone.ID), nil)
	expectStatus(t, res, http.StatusNotFound, body)
	res, body = alice.do("GET", fmt.Sprintf("/api/foods/%d/score", secret.ID), nil)
	expectStatus(t, res, http.StatusOK, body)

	res, body = bob.do("GET", fmt.Sprintf("/api/food-scores?ids=%d,%d,%d", secret.ID, evoo, gone.ID), nil)
	expectStatus(t, res, http.StatusOK, body)
	scores := body["scores"].([]any)
	if len(scores) != 1 || scores[0].(map[string]any)["foodId"] != float64(evoo) {
		t.Errorf("batch = %v", body)
	}

	for _, id := range []uint{secret.ID, gone.ID} {
		res, body = bob.do("POST", "/api/meal-scores", map[string]any{"items": []any{
			map[string]any{"foodId": evoo, "grams": 10}, map[string]any{"foodId": id, "grams": 10},
		}})
		expectStatus(t, res, http.StatusNotFound, body)
		if errorCode(body) != "food_not_found" {
			t.Errorf("meal with %d: %v", id, body)
		}
	}
}

func TestFoodScoresBatch(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("score-batch"))
	evoo, chips := e.seededFoodID("Extra Virgin Olive Oil"), e.seededFoodID("Potato chips, fried")

	res, body := c.do("GET", fmt.Sprintf("/api/food-scores?ids=%d,%%20%d,%d,999999999", evoo, chips, evoo), nil)
	expectStatus(t, res, http.StatusOK, body)
	var got []string
	for _, s := range body["scores"].([]any) {
		m := s.(map[string]any)
		got = append(got, fmt.Sprint(m["foodId"], ":", m["score"], ":", m["tier"], ":", m["source"]))
		if _, ok := m["tags"].([]any); !ok {
			t.Errorf("tags = %v", m)
		}
	}
	want := []string{fmt.Sprint(float64(evoo), ":92:green:curated"), fmt.Sprint(float64(chips), ":12:red:curated")}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("scores = %v, want %v", got, want)
	}

	many := make([]string, 101)
	for i := range many {
		many[i] = fmt.Sprint(i + 1)
	}
	for _, q := range []string{"", "?ids=", "?ids=abc", "?ids=1,,2", "?ids=-1", "?ids=1.5", "?ids=" + strings.Join(many, ",")} {
		res, body := c.do("GET", "/api/food-scores"+q, nil)
		expectStatus(t, res, http.StatusBadRequest, body)
		fields, _ := body["error"].(map[string]any)["fields"].(map[string]any)
		if errorCode(body) != "validation_failed" || fields["ids"] != "must be 1-100 comma-separated food ids" {
			t.Errorf("%q: %v", q, body)
		}
	}
	// 100 distinct ids after de-duplication are fine.
	res, body = c.do("GET", "/api/food-scores?ids=1,"+strings.Join(many[:100], ","), nil)
	expectStatus(t, res, http.StatusOK, body)
}

func mealItem(id uint, grams float64) map[string]any {
	return map[string]any{"foodId": id, "grams": grams}
}

func TestMealScoreMockBowlIs78(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("score-meal"))
	chicken, rice := e.seededFoodID("Chicken Breast, cooked"), e.seededFoodID("White Rice, cooked")
	evoo, broccoli := e.seededFoodID("Extra Virgin Olive Oil"), e.seededFoodID("Broccoli, steamed")
	chips := e.seededFoodID("Potato chips, fried")

	bowl := []any{mealItem(chicken, 150), mealItem(rice, 270), mealItem(evoo, 10), mealItem(broccoli, 100)}
	res, body := c.do("POST", "/api/meal-scores", map[string]any{"items": bowl})
	expectStatus(t, res, http.StatusOK, body)
	if body["score"] != 78.0 || body["tier"] != "green" || body["totalKcal"] != 721.9 {
		t.Errorf("body = %v", body)
	}
	var ids, scores, kcal, shares []float64
	contrib := 0.0
	for _, it := range body["items"].([]any) {
		m := it.(map[string]any)
		ids = append(ids, m["foodId"].(float64))
		scores = append(scores, m["score"].(float64))
		kcal = append(kcal, m["kcal"].(float64))
		shares = append(shares, m["share"].(float64))
		contrib += m["contribution"].(float64)
	}
	if !reflect.DeepEqual(ids, []float64{float64(chicken), float64(rice), float64(evoo), float64(broccoli)}) {
		t.Errorf("ids = %v", ids)
	}
	if !reflect.DeepEqual(scores, []float64{88, 55, 92, 84}) || !reflect.DeepEqual(kcal, []float64{247.5, 351, 88.4, 35}) {
		t.Errorf("scores = %v, kcal = %v", scores, kcal)
	}
	if !reflect.DeepEqual(shares, []float64{0.2876, 0.3138, 0.2223, 0.1763}) || math.Abs(contrib-77.83) > 0.02 {
		t.Errorf("shares = %v, contributions sum %v", shares, contrib)
	}

	reversed := []any{bowl[3], bowl[2], bowl[1], bowl[0]}
	res, body = c.do("POST", "/api/meal-scores", map[string]any{"items": reversed})
	expectStatus(t, res, http.StatusOK, body)
	if body["score"] != 78.0 {
		t.Errorf("reversed = %v", body["score"])
	}

	res, body = c.do("POST", "/api/meal-scores", map[string]any{"items": []any{mealItem(evoo, 10)}})
	expectStatus(t, res, http.StatusOK, body)
	if body["score"] != 92.0 {
		t.Errorf("single = %v", body["score"])
	}

	res, body = c.do("POST", "/api/meal-scores", map[string]any{"items": []any{mealItem(chips, 50), mealItem(broccoli, 100)}})
	expectStatus(t, res, http.StatusOK, body)
	if body["score"] != 39.0 || body["tier"] != "red" {
		t.Errorf("chips + broccoli = %v", body)
	}
}

func TestMealScoreValidation(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("score-meal-val"))
	evoo := e.seededFoodID("Extra Virgin Olive Oil")

	many := make([]any, 31)
	for i := range many {
		many[i] = mealItem(evoo, 10)
	}
	cases := []struct {
		body  any
		field string
		msg   string
	}{
		{map[string]any{}, "items", "must contain 1-30 foods"},
		{map[string]any{"items": []any{}}, "items", "must contain 1-30 foods"},
		{map[string]any{"items": many}, "items", "must contain 1-30 foods"},
		{map[string]any{"items": []any{mealItem(evoo, 10), mealItem(evoo, 0)}}, "items[1].grams", "must be greater than 0 and at most 2000"},
		{map[string]any{"items": []any{mealItem(evoo, 2001)}}, "items[0].grams", "must be greater than 0 and at most 2000"},
		{map[string]any{"items": []any{mealItem(0, 10)}}, "items[0].foodId", "required"},
	}
	for _, tc := range cases {
		res, body := c.do("POST", "/api/meal-scores", tc.body)
		expectStatus(t, res, http.StatusBadRequest, body)
		fields, _ := body["error"].(map[string]any)["fields"].(map[string]any)
		if errorCode(body) != "validation_failed" || fields[tc.field] != tc.msg {
			t.Errorf("%v: %v", tc.body, body)
		}
	}

	res, body := c.do("POST", "/api/meal-scores", map[string]any{"items": []any{mealItem(evoo, 10)}, "extra": 1})
	expectStatus(t, res, http.StatusBadRequest, body)
	if errorCode(body) != "invalid_json" {
		t.Errorf("unknown field: %v", body)
	}
	res, body = c.do("POST", "/api/meal-scores", map[string]any{"items": []any{mealItem(999999999, 10)}})
	expectStatus(t, res, http.StatusNotFound, body)
	if errorCode(body) != "food_not_found" {
		t.Errorf("unknown food: %v", body)
	}
}

func TestFoodScoreEndpointsRequireAuth(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	for _, r := range []struct {
		method, path string
		body         any
	}{
		{"GET", "/api/foods/1/score", nil},
		{"GET", "/api/food-scores?ids=1", nil},
		{"POST", "/api/meal-scores", map[string]any{"items": []any{mealItem(1, 10)}}},
	} {
		res, body := c.do(r.method, r.path, r.body)
		expectStatus(t, res, http.StatusUnauthorized, body)
		if errorCode(body) != "unauthenticated" {
			t.Errorf("%s %s: %v", r.method, r.path, body)
		}
	}
}

func TestSeedScoredFoodsIdempotent(t *testing.T) {
	e := setup(t)
	for i := 0; i < 2; i++ {
		if err := database.SeedFoodCatalog(e.db); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"Potato chips, fried", "White Rice, cooked"} {
		var n int64
		e.db.Model(&models.Food{}).Where("name = ? AND owner_user_id IS NULL", name).Count(&n)
		if n != 1 {
			t.Errorf("%q: %d global rows", name, n)
		}
	}
	var rice models.Food
	e.db.Where("name = ? AND owner_user_id IS NULL", "White Rice, cooked").First(&rice)
	if rice.Nutrition.CaloriesKcal != 130 || !rice.IsVerified {
		t.Errorf("rice = %+v", rice.Nutrition)
	}
}
