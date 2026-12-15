package httpapi_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/dietnow/backend/internal/models"
)

func TestFavoriteFoodsPersistAndStayPrivate(t *testing.T) {
	e := setup(t)
	alice, bob := e.newClient(), e.newClient()
	email := e.uniqueEmail("favorite-alice")
	alice.register(email)
	bob.register(e.uniqueEmail("favorite-bob"))
	oats := alice.catalogFood("Rolled Oats")
	path := fmt.Sprintf("/api/favorites/foods/%.0f", oats["id"])
	if oats["favorite"] != false {
		t.Fatalf("new account starts with a saved food: %v", oats)
	}
	for i := 0; i < 2; i++ {
		res, body := alice.do("PUT", path, nil)
		expectStatus(t, res, http.StatusOK, body)
		if body["favorite"] != true {
			t.Fatalf("save response: %v", body)
		}
	}
	// A fresh authenticated session sees the saved food, including its real score.
	fresh := e.newClient()
	res, body := fresh.do("POST", "/api/auth/login", map[string]string{"email": email, "password": testPassword})
	expectStatus(t, res, http.StatusOK, body)
	res, body = fresh.do("GET", "/api/favorites/foods", nil)
	expectStatus(t, res, http.StatusOK, body)
	foods := body["foods"].([]any)
	if len(foods) != 1 || foods[0].(map[string]any)["id"] != oats["id"] {
		t.Fatalf("expected one persisted favorite: %v", body)
	}
	searchFood := fresh.catalogFood("Rolled Oats")
	if searchFood["favorite"] != true {
		t.Fatalf("search did not restore saved heart: %v", searchFood)
	}
	res, score := fresh.do("GET", fmt.Sprintf("/api/foods/%.0f/score", oats["id"]), nil)
	expectStatus(t, res, http.StatusOK, score)
	if searchFood["longevityScore"] != score["score"] || foods[0].(map[string]any)["longevityScore"] != score["score"] {
		t.Fatalf("search/favorite score differs from scoring engine: %v, %v, %v", searchFood, foods, score)
	}
	res, body = bob.do("GET", "/api/favorites/foods", nil)
	expectStatus(t, res, http.StatusOK, body)
	if len(body["foods"].([]any)) != 0 || bob.catalogFood("Rolled Oats")["favorite"] != false {
		t.Fatal("Bob can see Alice's favorites")
	}
	res, body = bob.do("DELETE", path, nil)
	expectStatus(t, res, http.StatusOK, body)
	if alice.catalogFood("Rolled Oats")["favorite"] != true {
		t.Fatal("Bob removed Alice's favorite")
	}
	for i := 0; i < 2; i++ {
		res, body = alice.do("DELETE", path, nil)
		expectStatus(t, res, http.StatusOK, body)
	}
	res, body = fresh.do("GET", "/api/favorites/foods", nil)
	expectStatus(t, res, http.StatusOK, body)
	if len(body["foods"].([]any)) != 0 || fresh.catalogFood("Rolled Oats")["favorite"] != false {
		t.Fatalf("removed favorite persists: %v", body)
	}
}

func TestFavoriteFoodsVisibilityAndAuthentication(t *testing.T) {
	e := setup(t)
	alice, bob := e.newClient(), e.newClient()
	aliceID := alice.register(e.uniqueEmail("favorite-private"))
	bob.register(e.uniqueEmail("favorite-other"))
	food := e.privateFood(aliceID, "Private favorite", models.Macros{CaloriesKcal: 100})
	path := fmt.Sprintf("/api/favorites/foods/%d", food.ID)
	res, body := alice.do("PUT", path, nil)
	expectStatus(t, res, http.StatusOK, body)
	res, body = bob.do("PUT", path, nil)
	expectStatus(t, res, http.StatusNotFound, body)
	if err := e.db.Delete(&food).Error; err != nil {
		t.Fatal(err)
	}
	res, body = alice.do("GET", "/api/favorites/foods", nil)
	expectStatus(t, res, http.StatusOK, body)
	if len(body["foods"].([]any)) != 0 {
		t.Fatalf("soft-deleted food remains visible: %v", body)
	}
	res, body = alice.do("PUT", path, nil)
	expectStatus(t, res, http.StatusNotFound, body)
	for _, id := range []string{"0", "invalid", "999999999"} {
		res, body = alice.do("PUT", "/api/favorites/foods/"+id, nil)
		expectStatus(t, res, http.StatusNotFound, body)
	}
	anonymous := e.newClient()
	for _, request := range []struct{ method, path string }{
		{"GET", "/api/favorites/foods"}, {"PUT", path}, {"DELETE", path},
	} {
		res, body = anonymous.do(request.method, request.path, nil)
		expectStatus(t, res, http.StatusUnauthorized, body)
	}
}
