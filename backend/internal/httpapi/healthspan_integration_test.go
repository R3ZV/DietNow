package httpapi_test

import (
	"net/http"
	"slices"
	"testing"
)

func (c *client) healthspan(date string) map[string]any {
	c.e.t.Helper()
	res, body := c.do("GET", "/api/healthspan?date="+date, nil)
	expectStatus(c.e.t, res, http.StatusOK, body)
	return body
}

func healthMetric(list any, key string) map[string]any {
	for _, m := range list.([]any) {
		if mm := m.(map[string]any); mm["key"] == key {
			return mm
		}
	}
	return nil
}

func gapKeys(body map[string]any) []string {
	var out []string
	for _, g := range body["gaps"].([]any) {
		out = append(out, g.(string))
	}
	return out
}

func TestHealthspanGapAnalysis(t *testing.T) {
	e := setup(t)
	alice, bob := e.newClient(), e.newClient()
	res, body := alice.do("GET", "/api/healthspan", nil)
	expectStatus(t, res, http.StatusUnauthorized, body)
	alice.register(e.uniqueEmail("healthspan-a"))
	bob.register(e.uniqueEmail("healthspan-b"))

	res, body = alice.do("GET", "/api/healthspan?date=2026-13-01", nil)
	expectStatus(t, res, http.StatusBadRequest, body)

	const refined, balanced = "2026-11-09", "2026-11-10"
	alice.logMeal(refined, "breakfast", alice.catalogFood("White Bread")["id"], 150)
	alice.logMeal(refined, "lunch", alice.catalogFood("White Rice, cooked")["id"], 300)
	alice.logMeal(refined, "dinner", alice.catalogFood("Chicken Breast, cooked")["id"], 250)

	day := alice.healthspan(refined)
	for _, key := range []string{"fiber", "omega3", "vitaminD", "magnesium"} {
		if m := healthMetric(day["metrics"], key); m["status"] != "low" {
			t.Errorf("refined day %s: %v", key, m)
		}
		if !slices.Contains(gapKeys(day), key) {
			t.Errorf("refined day gaps %v lack %s", gapKeys(day), key)
		}
	}
	if num(day, "compliance", "score") >= 50 || day["foodsLogged"] != 3.0 {
		t.Errorf("refined day: %v", day["compliance"])
	}

	alice.logMeal(balanced, "breakfast", alice.catalogFood("Blueberries")["id"], 300)
	alice.logMeal(balanced, "lunch", alice.catalogFood("Broccoli, steamed")["id"], 450)
	alice.logMeal(balanced, "lunch", alice.catalogFood("Extra Virgin Olive Oil")["id"], 30)
	alice.logMeal(balanced, "dinner", alice.catalogFood("Salmon, baked")["id"], 250)

	day = alice.healthspan(balanced)
	if day["compliance"].(map[string]any)["level"] != "high" {
		t.Errorf("balanced day compliance %v", day["compliance"])
	}
	for _, key := range []string{"fiber", "omega3", "vitaminD"} {
		if m := healthMetric(day["metrics"], key); m["status"] == "low" {
			t.Errorf("balanced day %s still low: %v", key, m)
		}
	}

	week := day["week"].(map[string]any)
	if week["from"] != "2026-11-04" || week["daysLogged"] != 2.0 {
		t.Fatalf("week window: %v", week)
	}
	if m := healthMetric(week["metrics"], "potassium"); m["status"] != "low" || m["note"] != "Low in your diet this week" {
		t.Errorf("weekly potassium %v", m)
	}
	if m := healthMetric(week["metrics"], "vitaminK"); m["status"] == "low" {
		t.Errorf("weekly vitamin K %v", m)
	}

	other := bob.healthspan(balanced)
	if other["foodsLogged"] != 0.0 || other["week"].(map[string]any)["daysLogged"] != 0.0 {
		t.Fatalf("bob sees alice's meals: %v", other)
	}
}
