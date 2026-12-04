package httpapi_test

import (
	"net/http"
	"testing"
)

func TestSignupBaselineWithoutHistory(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	payload := map[string]any{"email": e.uniqueEmail("baseline"), "password": testPassword, "startingWeightKg": 301}
	res, body := c.do("POST", "/api/auth/register", payload)
	expectStatus(t, res, http.StatusBadRequest, body)
	payload["startingWeightKg"] = 75.6
	res, body = c.do("POST", "/api/auth/register", payload)
	expectStatus(t, res, http.StatusCreated, body)
	res, body = c.do("GET", "/api/weights?from=2026-11-01&to=2026-11-30", nil)
	expectStatus(t, res, http.StatusOK, body)
	if body["signupWeightKg"] != 75.6 || len(body["entries"].([]any)) != 0 {
		t.Fatalf("expected signup baseline with no weigh-ins: %v", body)
	}
}

func TestWeightLogging(t *testing.T) {
	e := setup(t)
	alice, bob := e.newClient(), e.newClient()
	const day = "2026-11-11"
	const path = "/api/weights/" + day
	res, body := alice.do("PUT", path, map[string]any{"weightKg": 73.4})
	expectStatus(t, res, http.StatusUnauthorized, body)
	alice.register(e.uniqueEmail("weight-a"))
	bob.register(e.uniqueEmail("weight-b"))
	for _, kg := range []float64{30, 300, 73.4} {
		res, body = alice.do("PUT", path, map[string]any{"weightKg": kg})
		expectStatus(t, res, http.StatusNoContent, body)
	}
	for _, kg := range []float64{29.9, 300.1, 73.45} {
		res, body = alice.do("PUT", path, map[string]any{"weightKg": kg})
		expectStatus(t, res, http.StatusBadRequest, body)
	}
	res, body = alice.do("PUT", "/api/weights/2026-02-31", map[string]any{"weightKg": 70})
	expectStatus(t, res, http.StatusBadRequest, body)
	res, body = alice.do("GET", "/api/weights?from="+day+"&to="+day, nil)
	expectStatus(t, res, http.StatusOK, body)
	entries := body["entries"].([]any)
	if len(entries) != 1 || num(entries[0], "weightKg") != 73.4 {
		t.Fatalf("expected a single updated weigh-in: %v", entries)
	}
	if alice.summary(day)["weightKg"] != 73.4 || bob.summary(day)["weightKg"] != nil || alice.summary("2026-11-12")["weightKg"] != nil {
		t.Fatal("daily weight did not match the user and date")
	}
}
