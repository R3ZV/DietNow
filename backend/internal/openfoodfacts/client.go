// Package openfoodfacts looks packaged products up by barcode in the public
// Open Food Facts database and maps them to the app's per-100 g food model.
package openfoodfacts

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dietnow/backend/internal/models"
)

var (
	// ErrNotFound means Open Food Facts has no such food product.
	ErrNotFound = errors.New("openfoodfacts: product not found")
	// ErrNoNutrition means the product exists but without usable nutrition facts.
	ErrNoNutrition = errors.New("openfoodfacts: product has no usable nutrition facts")
)

const (
	maxResponseBytes = 4 << 20
	maxNameRunes     = 200  // foods.name
	maxBrandRunes    = 120  // foods.brand
	maxServingG      = 2000 // the largest portion a meal accepts
	maxKcalPer100g   = 950  // pure fat is about 900
	kjPerKcal        = 4.184
	fields           = "product_name,product_name_en,brands,product_type,serving_size,serving_quantity," +
		"serving_quantity_unit,nova_group,nutriments"
)

// Client calls the Open Food Facts API.
type Client struct {
	BaseURL string
	// UserAgent identifies the app; Open Food Facts blocks anonymous clients.
	UserAgent string
	HTTP      *http.Client
}

// New returns a client for the public worldwide database.
func New() *Client {
	return &Client{
		BaseURL:   "https://world.openfoodfacts.org",
		UserAgent: "food-tracker/1.0",
		HTTP:      &http.Client{Timeout: 10 * time.Second},
	}
}

type product struct {
	Name         string            `json:"product_name"`
	NameEN       string            `json:"product_name_en"`
	Brands       string            `json:"brands"`
	Type         string            `json:"product_type"`
	ServingSize  string            `json:"serving_size"`
	ServingQty   number            `json:"serving_quantity"`
	ServingUnit  string            `json:"serving_quantity_unit"`
	NovaGroup    number            `json:"nova_group"`
	RawNutrients map[string]number `json:"nutriments"`
}

// number accepts JSON numbers and numeric strings, which Open Food Facts mixes.
// Anything else counts as missing.
type number struct {
	value float64
	ok    bool
}

func (n *number) UnmarshalJSON(b []byte) error {
	v, err := strconv.ParseFloat(strings.TrimSpace(strings.Trim(string(b), `"`)), 64)
	if err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
		*n = number{value: v, ok: true}
	}
	return nil
}

// Lookup fetches the product with a barcode from NormalizeBarcode.
func (c *Client) Lookup(ctx context.Context, barcode string) (models.Food, error) {
	u := c.BaseURL + "/api/v2/product/" + url.PathEscape(barcode) + ".json?fields=" + url.QueryEscape(fields)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return models.Food{}, err
	}
	req.Header.Set("User-Agent", c.UserAgent)
	req.Header.Set("Accept", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return models.Food{}, fmt.Errorf("openfoodfacts: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return models.Food{}, ErrNotFound
	}
	if res.StatusCode != http.StatusOK {
		return models.Food{}, fmt.Errorf("openfoodfacts: HTTP %d", res.StatusCode)
	}
	var body struct {
		Status  int     `json:"status"`
		Product product `json:"product"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, maxResponseBytes)).Decode(&body); err != nil {
		return models.Food{}, fmt.Errorf("openfoodfacts: decode response: %w", err)
	}
	if body.Status != 1 || (body.Product.Type != "" && body.Product.Type != "food") {
		return models.Food{}, ErrNotFound
	}
	return body.Product.food(barcode)
}

func (p product) food(barcode string) (models.Food, error) {
	grams, unit := p.serving()
	n := nutrients{raw: p.RawNutrients, servingG: grams}

	macros := models.Macros{ProteinG: n.grams("proteins"), CarbsG: n.grams("carbohydrates"), FatG: n.grams("fat")}
	kcal, ok := n.per100g("energy-kcal")
	if !ok {
		var kj float64
		if kj, ok = n.per100g("energy-kj"); !ok {
			kj, ok = n.per100g("energy")
		}
		kcal = kj / kjPerKcal
	}
	if !ok {
		kcal = 4*macros.ProteinG + 4*macros.CarbsG + 9*macros.FatG
		ok = kcal > 0
	}
	// Entries are crowd-sourced: refuse impossible values (often kJ typed as
	// kcal) instead of letting them into someone's daily totals.
	if !ok || kcal > maxKcalPer100g || max(macros.ProteinG, macros.CarbsG, macros.FatG) > 100 {
		return models.Food{}, ErrNoNutrition
	}
	macros.CaloriesKcal = kcal

	sodium, ok := n.per100g("sodium")
	if !ok {
		sodium = n.grams("salt") / 2.5
	}
	return models.Food{
		Name:        p.displayName(barcode),
		Brand:       truncate(p.brand(), maxBrandRunes),
		Barcode:     &barcode,
		ServingG:    grams,
		ServingUnit: unit,
		NovaGroup:   int(p.NovaGroup.value),
		AddedSugarG: n.grams("added-sugars"),
		Nutrition:   macros,
		Micros: models.Micros{
			FiberG: n.grams("fiber"), SugarG: n.grams("sugars"), Omega3G: n.grams("omega-3-fat"),
			SodiumMG: sodium * 1e3, PotassiumMG: n.grams("potassium") * 1e3, MagnesiumMG: n.grams("magnesium") * 1e3,
			CalciumMG: n.grams("calcium") * 1e3, IronMG: n.grams("iron") * 1e3,
			VitaminAUG: n.grams("vitamin-a") * 1e6, VitaminCMG: n.grams("vitamin-c") * 1e3,
			VitaminDUG: n.grams("vitamin-d") * 1e6, VitaminEMG: n.grams("vitamin-e") * 1e3,
			VitaminKUG: n.grams("vitamin-k") * 1e6,
		},
	}, nil
}

// nutrients reads Open Food Facts nutriments, which are in grams.
type nutrients struct {
	raw      map[string]number
	servingG float64
}

// per100g prefers the per-100 g value and otherwise scales the per-serving one.
func (n nutrients) per100g(name string) (float64, bool) {
	if v := n.raw[name+"_100g"]; v.ok {
		return max(v.value, 0), true
	}
	if v := n.raw[name+"_serving"]; v.ok && n.servingG > 0 {
		return max(v.value, 0) * 100 / n.servingG, true
	}
	return 0, false
}

func (n nutrients) grams(name string) float64 {
	v, _ := n.per100g(name)
	return v
}

// oneUnit matches "1 bar (60 g)" and captures "bar".
var oneUnit = regexp.MustCompile(`^\s*1\s+(\pL[\pL ]{1,18}\pL)\s*\(`)

// serving is the grams of one serving and its name; 0 and "" when unknown.
// Millilitres count as grams, as drinks list their nutrition per 100 ml.
func (p product) serving() (float64, string) {
	g := p.ServingQty.value
	unit := strings.ToLower(p.ServingUnit)
	if g <= 0 || g > maxServingG || (unit != "" && unit != "g" && unit != "ml") {
		return 0, ""
	}
	if m := oneUnit.FindStringSubmatch(p.ServingSize); m != nil {
		return g, strings.ToLower(m[1])
	}
	return g, "serving"
}

func (p product) brand() string {
	first, _, _ := strings.Cut(p.Brands, ",")
	return strings.TrimSpace(first)
}

func (p product) displayName(barcode string) string {
	for _, name := range []string{p.NameEN, p.Name, p.brand()} {
		if name = strings.TrimSpace(name); name != "" {
			return truncate(name, maxNameRunes)
		}
	}
	return "Product " + barcode
}

func truncate(s string, runes int) string {
	if r := []rune(s); len(r) > runes {
		return string(r[:runes])
	}
	return s
}
