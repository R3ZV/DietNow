package foodscore

import (
	"encoding/json"
	"os"
	"reflect"
	"regexp"
	"testing"
)

var kebab = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

func TestCatalog_Invariants(t *testing.T) {
	entries := Catalog()
	if len(entries) < 40 {
		t.Fatalf("catalog has %d entries, want at least 40", len(entries))
	}
	keys := map[string]bool{}
	for _, e := range entries {
		if !kebab.MatchString(e.Key) {
			t.Errorf("key %q is not kebab-case", e.Key)
		}
		if keys[e.Key] {
			t.Errorf("duplicate key %q", e.Key)
		}
		keys[e.Key] = true
	}
	ids := map[int64]string{}
	aliases := map[string]string{}
	for _, e := range entries {
		if e.Name == "" || e.Category == "" || e.Note == "" {
			t.Errorf("%s: name, category and note are required", e.Key)
		}
		if len(e.Components) == 0 {
			t.Errorf("%s: no components", e.Key)
		}
		for _, c := range e.Components {
			if c.Points == 0 || c.Label == "" {
				t.Errorf("%s: invalid component %+v", e.Key, c)
			}
		}
		if s := e.Score(); s < 0 || s > 100 {
			t.Errorf("%s: score %d outside 0-100", e.Key, s)
		}
		for _, id := range e.FDCIDs {
			if other, dup := ids[id]; dup {
				t.Errorf("FDC id %d on both %s and %s", id, other, e.Key)
			}
			ids[id] = e.Key
		}
		for _, a := range e.Aliases {
			if NormalizeName(a) != a {
				t.Errorf("%s: alias %q is not normalized", e.Key, a)
			}
			if other, dup := aliases[a]; dup {
				t.Errorf("alias %q on both %s and %s", a, other, e.Key)
			}
			aliases[a] = e.Key
		}
		if e.CompareTo == e.Key || !keys[e.CompareTo] {
			t.Errorf("%s: compareTo %q must be another existing key", e.Key, e.CompareTo)
		}
		var hasPos, hasNeg bool
		for _, tag := range e.Tags {
			switch tag.Kind {
			case TagPositive:
				hasPos = true
			case TagNegative:
				hasNeg = true
			default:
				t.Errorf("%s: tag %q has kind %q", e.Key, tag.Label, tag.Kind)
			}
			if tag.Label == "" {
				t.Errorf("%s: empty tag label", e.Key)
			}
		}
		switch TierOf(e.Score()) {
		case TierGreen:
			if !hasPos {
				t.Errorf("%s: green entry without a positive tag", e.Key)
			}
		case TierRed:
			if !hasNeg {
				t.Errorf("%s: red entry without a negative tag", e.Key)
			}
		}
	}
}

func lookup(t *testing.T, key string) Entry {
	t.Helper()
	e, ok := Lookup(key)
	if !ok {
		t.Fatalf("Lookup(%q) found nothing", key)
	}
	return e
}

func TestCatalog_EVOOBreakdownMatchesMock(t *testing.T) {
	e := lookup(t, "evoo")
	want := []Component{
		{"Healthy fat profile — 73% monounsaturated (oleic acid)", 48},
		{"Polyphenols (oleocanthal) — anti-inflammatory", 26},
		{"Vitamin E & K — antioxidant protection", 18},
	}
	if !reflect.DeepEqual(e.Components, want) {
		t.Errorf("components = %+v", e.Components)
	}
	if e.Score() != 92 || TierOf(e.Score()) != TierGreen {
		t.Errorf("score = %d", e.Score())
	}
	wantTags := []Tag{{"healthy fats", TagPositive}, {"polyphenols", TagPositive}}
	if !reflect.DeepEqual(e.Tags, wantTags) {
		t.Errorf("tags = %+v", e.Tags)
	}
	cmp := lookup(t, e.CompareTo)
	if cmp.Key != "potato-chips-fried" || cmp.Name != "Potato chips, fried" || cmp.Score() != 12 {
		t.Errorf("comparison = %s %q %d", cmp.Key, cmp.Name, cmp.Score())
	}
}

func TestCatalog_ChipsIsRedWithNegativeTags(t *testing.T) {
	e := lookup(t, "potato-chips-fried")
	var points []int
	for _, c := range e.Components {
		points = append(points, c.Points)
	}
	if !reflect.DeepEqual(points, []int{30, -10, -8}) {
		t.Errorf("points = %v", points)
	}
	if TierOf(e.Score()) != TierRed {
		t.Errorf("tier = %s", TierOf(e.Score()))
	}
	wantTags := []Tag{{"fried", TagNegative}, {"ultra-processed", TagNegative}}
	if !reflect.DeepEqual(e.Tags, wantTags) {
		t.Errorf("tags = %+v", e.Tags)
	}
}

func TestCatalog_MockAnchorScores(t *testing.T) {
	want := map[string]int{
		"evoo": 92, "olives": 74, "butter": 35, "potato-chips-fried": 12,
		"chicken-breast-cooked": 88, "chicken-breast-raw": 85, "chicken-thigh": 52,
		"white-rice": 55, "broccoli": 84,
	}
	for key, score := range want {
		if got := lookup(t, key).Score(); got != score {
			t.Errorf("%s = %d, want %d", key, got, score)
		}
	}
}

func TestCatalog_ReturnsCopy(t *testing.T) {
	first := Catalog()
	first[0].Key = "mutated"
	first[0].Components[0].Points = -999
	first[0].Tags[0].Label = "mutated"
	first[0].FDCIDs[0] = 1
	second := Catalog()
	if second[0].Key == "mutated" || second[0].Components[0].Points == -999 ||
		second[0].Tags[0].Label == "mutated" || second[0].FDCIDs[0] == 1 {
		t.Fatal("Catalog exposes the internal data")
	}
	e, _ := Lookup(second[0].Key)
	e.Components[0].Points = -999
	if again, _ := Lookup(second[0].Key); again.Components[0].Points == -999 {
		t.Fatal("Lookup exposes the internal data")
	}
}

// TestCatalog_FDCIDsExistInDataset checks every FDC id against the USDA
// Foundation Foods file. The file is git-ignored, so the test skips without
// it; set DIETNOW_DATASET to its path when running from elsewhere.
func TestCatalog_FDCIDsExistInDataset(t *testing.T) {
	path := "../../../dataset/FoodData_Central_foundation_food_json_2026-10-29.json"
	if _, err := os.Stat(path); err != nil {
		path = os.Getenv("DIETNOW_DATASET")
	}
	if path == "" {
		t.Skip("USDA dataset not available (set DIETNOW_DATASET)")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Skipf("USDA dataset not readable: %v", err)
	}
	var data struct {
		FoundationFoods []struct {
			FDCID int64 `json:"fdcId"`
		}
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	known := map[int64]bool{}
	for _, f := range data.FoundationFoods {
		known[f.FDCID] = true
	}
	for _, e := range Catalog() {
		for _, id := range e.FDCIDs {
			if !known[id] {
				t.Errorf("%s: FDC id %d is not in the dataset", e.Key, id)
			}
		}
	}
}
