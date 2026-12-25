package openfoodfacts

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/models"
)

const code = "3017620422003"

// lookup serves body with status as Open Food Facts and looks code up.
func lookup(t *testing.T, status int, body string) (models.Food, error) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/product/"+code+".json" {
			t.Errorf("path = %s", r.URL.Path)
		}
		if r.Header.Get("User-Agent") == "" || strings.HasPrefix(r.Header.Get("User-Agent"), "Go-http-client") {
			t.Errorf("Open Food Facts asks clients to identify themselves, got %q", r.Header.Get("User-Agent"))
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	c := New()
	c.BaseURL = srv.URL
	return c.Lookup(context.Background(), code)
}

func productJSON(fields string) string { return `{"status":1,"product":{` + fields + `}}` }

func near(a, b float64) bool { return math.Abs(a-b) < 0.01 }

func TestLookupMapsProductPer100g(t *testing.T) {
	f, err := lookup(t, 200, productJSON(`"product_name":"Protein bar","brands":"Acme, Other","product_type":"food",
		"nova_group":4,"serving_size":"1 bar (60 g)","serving_quantity":"60","serving_quantity_unit":"g",
		"nutriments":{"energy-kcal_100g":358.3,"proteins_100g":33.3,"carbohydrates_100g":"26.7","fat_100g":10,
		"fiber_100g":5,"sugars_100g":8,"added-sugars_100g":7,"sodium_100g":0.25,"potassium_100g":0.3,"magnesium_100g":0.05,
		"calcium_100g":0.12,"iron_100g":0.002,"vitamin-a_100g":0.0001,"vitamin-c_100g":0.02,"vitamin-d_100g":0.000005,
		"vitamin-e_100g":0.003,"vitamin-k_100g":0.00003,"omega-3-fat_100g":1.5}`))
	if err != nil {
		t.Fatal(err)
	}
	if f.Name != "Protein bar" || f.Brand != "Acme" || f.Barcode == nil || *f.Barcode != code {
		t.Errorf("identity = %q %q %v", f.Name, f.Brand, f.Barcode)
	}
	if f.OwnerUserID != nil || f.IsVerified {
		t.Error("scanned products are shared and unverified")
	}
	if f.ServingG != 60 || f.ServingUnit != "bar" || f.NovaGroup != 4 || f.AddedSugarG != 7 {
		t.Errorf("serving/processing = %v %q %v %v", f.ServingG, f.ServingUnit, f.NovaGroup, f.AddedSugarG)
	}
	if f.Nutrition != (models.Macros{CaloriesKcal: 358.3, ProteinG: 33.3, CarbsG: 26.7, FatG: 10}) {
		t.Errorf("macros = %+v", f.Nutrition)
	}
	m := f.Micros
	// Open Food Facts gives every nutrient in grams; ours are mg and µg.
	for name, v := range map[string][2]float64{
		"fiber": {m.FiberG, 5}, "sugar": {m.SugarG, 8}, "sodium": {m.SodiumMG, 250}, "potassium": {m.PotassiumMG, 300},
		"magnesium": {m.MagnesiumMG, 50}, "calcium": {m.CalciumMG, 120}, "iron": {m.IronMG, 2}, "A": {m.VitaminAUG, 100},
		"C": {m.VitaminCMG, 20}, "D": {m.VitaminDUG, 5}, "E": {m.VitaminEMG, 3}, "K": {m.VitaminKUG, 30}, "omega3": {m.Omega3G, 1.5},
	} {
		if !near(v[0], v[1]) {
			t.Errorf("%s = %v, want %v", name, v[0], v[1])
		}
	}
}

func TestLookupNormalizesPerServingData(t *testing.T) {
	f, err := lookup(t, 200, productJSON(`"product_name":"Cola","serving_size":"330 ml","serving_quantity":330,"serving_quantity_unit":"ml",
		"nutriments":{"energy-kcal_serving":145.2,"carbohydrates_serving":35.97}`))
	if err != nil {
		t.Fatal(err)
	}
	if !near(f.Nutrition.CaloriesKcal, 44) || !near(f.Nutrition.CarbsG, 10.9) || f.ServingUnit != "serving" {
		t.Errorf("got %+v %q", f.Nutrition, f.ServingUnit)
	}
}

func TestLookupEnergyFallbacks(t *testing.T) {
	for name, c := range map[string]struct {
		nutriments string
		want       float64
	}{
		"kilojoules": {`"energy-kj_100g":418.4,"proteins_100g":1`, 100},
		"energy":     {`"energy_100g":836.8`, 200},
		"macros":     {`"proteins_100g":10,"carbohydrates_100g":10,"fat_100g":10`, 170},
		"zero kcal":  {`"energy-kcal_100g":0`, 0},
	} {
		t.Run(name, func(t *testing.T) {
			f, err := lookup(t, 200, productJSON(`"product_name":"X","nutriments":{`+c.nutriments+`}`))
			if err != nil || !near(f.Nutrition.CaloriesKcal, c.want) {
				t.Errorf("kcal = %v, %v; want %v", f.Nutrition.CaloriesKcal, err, c.want)
			}
		})
	}
}

func TestLookupSodiumFallsBackToSalt(t *testing.T) {
	f, err := lookup(t, 200, productJSON(`"product_name":"X","nutriments":{"energy-kcal_100g":10,"salt_100g":1}`))
	if err != nil || !near(f.Micros.SodiumMG, 400) {
		t.Errorf("sodium = %v, %v", f.Micros.SodiumMG, err)
	}
}

func TestLookupServing(t *testing.T) {
	for name, c := range map[string]struct {
		fields, unit string
		grams        float64
	}{
		"no serving":         {`"serving_size":""`, "", 0},
		"unnamed":            {`"serving_size":"15 g","serving_quantity":15`, "serving", 15},
		"several pieces":     {`"serving_size":"3 cookies (30 g)","serving_quantity":30`, "serving", 30},
		"capitals":           {`"serving_size":"1 Portion (330 ml)","serving_quantity":330,"serving_quantity_unit":"ml"`, "portion", 330},
		"weight as the unit": {`"serving_size":"1 oz (28 g)","serving_quantity":28`, "serving", 28},
		"larger than a meal": {`"serving_size":"1 box (5000 g)","serving_quantity":5000`, "", 0},
		"unknown unit":       {`"serving_size":"1 l","serving_quantity":1,"serving_quantity_unit":"l"`, "", 0},
	} {
		t.Run(name, func(t *testing.T) {
			f, err := lookup(t, 200, productJSON(`"product_name":"X",`+c.fields+`,"nutriments":{"energy-kcal_100g":10}`))
			if err != nil || f.ServingUnit != c.unit || f.ServingG != c.grams {
				t.Errorf("serving = %q %v, %v; want %q %v", f.ServingUnit, f.ServingG, err, c.unit, c.grams)
			}
		})
	}
}

func TestLookupNames(t *testing.T) {
	long := strings.Repeat("ș", 300)
	for name, c := range map[string]struct{ fields, want string }{
		"English preferred":  {`"product_name":"Barre","product_name_en":"Bar"`, "Bar"},
		"brand when unnamed": {`"product_name":" ","brands":"Acme"`, "Acme"},
		"barcode at last":    {`"product_name":""`, "Product " + code},
		"cut to the column":  {`"product_name":"` + long + `"`, long[:400]},
	} {
		t.Run(name, func(t *testing.T) {
			f, err := lookup(t, 200, productJSON(c.fields+`,"nutriments":{"energy-kcal_100g":10}`))
			if err != nil || f.Name != c.want || utf8.RuneCountInString(f.Name) > 200 {
				t.Errorf("name = %q, %v", f.Name, err)
			}
		})
	}
}

func TestLookupErrors(t *testing.T) {
	for name, c := range map[string]struct {
		status int
		body   string
		want   error // nil = any other error
	}{
		"unknown, status 0":    {200, `{"status":0}`, ErrNotFound},
		"unknown, HTTP 404":    {404, `{"status":0}`, ErrNotFound},
		"not a food":           {200, productJSON(`"product_name":"Shampoo","product_type":"beauty"`), ErrNotFound},
		"no nutrition facts":   {200, productJSON(`"product_name":"X","nutriments":{}`), ErrNoNutrition},
		"impossible nutrition": {200, productJSON(`"product_name":"X","nutriments":{"energy-kcal_100g":10,"fat_100g":900}`), ErrNoNutrition},
		"impossible energy":    {200, productJSON(`"product_name":"X","nutriments":{"energy-kcal_100g":2252}`), ErrNoNutrition},
		"rate limited":         {429, ``, nil},
		"server error":         {500, `{"status":0}`, nil},
		"an HTML error page":   {200, `<html>`, nil},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := lookup(t, c.status, c.body)
			if err == nil {
				t.Fatal("no error")
			}
			if c.want != nil && !errors.Is(err, c.want) {
				t.Errorf("err = %v, want %v", err, c.want)
			}
			if c.want == nil && (errors.Is(err, ErrNotFound) || errors.Is(err, ErrNoNutrition)) {
				t.Errorf("an outage must not look like a missing product: %v", err)
			}
		})
	}
}
