package httpapi

import (
	"net/url"
	"reflect"
	"testing"

	"github.com/dietnow/backend/internal/repository"
)

func TestParseFoodFilter(t *testing.T) {
	const (
		sortMsg = "must be relevance, protein or calories"
		tagsMsg = "must be a comma-separated list of high-protein, vegetarian, low-fat, low-carb"
		kcalMsg = "must be a whole number between 1 and 1000"
	)
	relevance := repository.FoodFilter{Sort: repository.SortRelevance}
	cases := []struct {
		name   string
		query  string
		want   repository.FoodFilter
		errKey string
		errMsg string
	}{
		{name: "empty", query: "", want: relevance},
		{name: "empty values", query: "sort=&tags=&maxKcal=", want: relevance},
		{name: "unknown params ignored", query: "foo=bar", want: relevance},
		{name: "relevance", query: "sort=relevance", want: relevance},
		{name: "protein", query: "sort=protein", want: repository.FoodFilter{Sort: repository.SortProtein}},
		{name: "calories", query: "sort=calories", want: repository.FoodFilter{Sort: repository.SortCalories}},
		{name: "sort is case-sensitive", query: "sort=Protein", errKey: "sort", errMsg: sortMsg},
		{name: "unknown sort", query: "sort=popular", errKey: "sort", errMsg: sortMsg},
		{name: "tags deduplicated", query: "tags=vegetarian,high-protein,vegetarian",
			want: repository.FoodFilter{Sort: repository.SortRelevance, Tags: []repository.DietTag{repository.TagHighProtein, repository.TagVegetarian}}},
		{name: "tags trimmed", query: "tags=+low-fat+,+low-carb+",
			want: repository.FoodFilter{Sort: repository.SortRelevance, Tags: []repository.DietTag{repository.TagLowFat, repository.TagLowCarb}}},
		{name: "repeated tags combined", query: "tags=low-carb&tags=&tags=vegetarian",
			want: repository.FoodFilter{Sort: repository.SortRelevance, Tags: []repository.DietTag{repository.TagVegetarian, repository.TagLowCarb}}},
		{name: "lone comma", query: "tags=,", errKey: "tags", errMsg: tagsMsg},
		{name: "trailing comma", query: "tags=high-protein,", errKey: "tags", errMsg: tagsMsg},
		{name: "unknown tag", query: "tags=vegan", errKey: "tags", errMsg: tagsMsg},
		{name: "maxKcal 1", query: "maxKcal=1", want: repository.FoodFilter{Sort: repository.SortRelevance, MaxKcal: 1}},
		{name: "maxKcal 1000", query: "maxKcal=1000", want: repository.FoodFilter{Sort: repository.SortRelevance, MaxKcal: 1000}},
		{name: "maxKcal 0", query: "maxKcal=0", errKey: "maxKcal", errMsg: kcalMsg},
		{name: "maxKcal 1001", query: "maxKcal=1001", errKey: "maxKcal", errMsg: kcalMsg},
		{name: "maxKcal fraction", query: "maxKcal=99.5", errKey: "maxKcal", errMsg: kcalMsg},
		{name: "maxKcal text", query: "maxKcal=abc", errKey: "maxKcal", errMsg: kcalMsg},
		{name: "maxKcal negative", query: "maxKcal=-5", errKey: "maxKcal", errMsg: kcalMsg},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			v, err := url.ParseQuery(tc.query)
			if err != nil {
				t.Fatal(err)
			}
			got, errs := parseFoodFilter(v)
			if tc.errKey != "" {
				if len(errs) != 1 || errs[tc.errKey] != tc.errMsg {
					t.Fatalf("errors: %v, want %s=%q", errs, tc.errKey, tc.errMsg)
				}
				return
			}
			if len(errs) != 0 {
				t.Fatalf("unexpected errors: %v", errs)
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestParseFoodFilterReportsEveryInvalidField(t *testing.T) {
	v, _ := url.ParseQuery("sort=x&tags=vegan&maxKcal=0")
	_, errs := parseFoodFilter(v)
	for _, key := range []string{"sort", "tags", "maxKcal"} {
		if errs[key] == "" {
			t.Errorf("missing %s in %v", key, errs)
		}
	}
}
