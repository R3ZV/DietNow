package foodscore

import (
	"testing"

	"github.com/dietnow/backend/internal/models"
)

func TestNormalizeName(t *testing.T) {
	cases := map[string]string{
		"Chicken Breast, cooked": "chicken breast cooked",
		"  Olives,  oil-packed ": "olives oil packed",
		"":                       "",
		"Crème fraîche 30%":      "crème fraîche 30",
	}
	for in, want := range cases {
		if got := NormalizeName(in); got != want {
			t.Errorf("NormalizeName(%q) = %q, want %q", in, got, want)
		}
	}
}

func fdc(id int64) *int64 { return &id }

func owner(id uint) *uint { return &id }

func mustMatch(t *testing.T, f models.Food, wantKey string) {
	t.Helper()
	e, ok := Match(f)
	if !ok {
		t.Fatalf("Match(%q) found nothing, want %q", f.Name, wantKey)
	}
	if e.Key != wantKey {
		t.Fatalf("Match(%q) = %q, want %q", f.Name, e.Key, wantKey)
	}
}

func TestMatch_ByFDCID(t *testing.T) {
	mustMatch(t, models.Food{Name: "Oil, olive, extra virgin", FDCID: fdc(748608)}, "evoo")
}

func TestMatch_ByAliasForGlobalFood(t *testing.T) {
	mustMatch(t, models.Food{Name: "Broccoli, steamed"}, "broccoli")
	mustMatch(t, models.Food{Name: "White Rice, cooked"}, "white-rice")
	mustMatch(t, models.Food{Name: "Extra Virgin Olive Oil"}, "evoo")
	mustMatch(t, models.Food{Name: "Chicken Breast, cooked"}, "chicken-breast-cooked")
}

func TestMatch_FDCIDTakesPrecedence(t *testing.T) {
	mustMatch(t, models.Food{Name: "Broccoli, steamed", FDCID: fdc(790508)}, "butter")
}

func TestMatch_PrivateFoodNeverMatches(t *testing.T) {
	if e, ok := Match(models.Food{Name: "Extra virgin olive oil", OwnerUserID: owner(7)}); ok {
		t.Fatalf("private food matched %q", e.Key)
	}
}

func TestMatch_UnknownFood(t *testing.T) {
	if e, ok := Match(models.Food{Name: "Grandma's Protein Pancakes"}); ok {
		t.Fatalf("unknown food matched %q", e.Key)
	}
	if e, ok := Match(models.Food{Name: "Cheese, cheddar", FDCID: fdc(1)}); ok {
		t.Fatalf("unknown FDC id matched %q", e.Key)
	}
}
