package httpapi_test

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/dietnow/backend/internal/database"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/repository"
	"gorm.io/gorm"
)

// filterFixture creates the #62 search fixtures inside tx and returns the
// searching user, the fixtures and the name of every fixture by id.
func filterFixtures(t *testing.T, tx *gorm.DB) (models.User, []models.Food) {
	t.Helper()
	user := models.User{Email: fmt.Sprintf("filters-%d@example.com", time.Now().UnixNano()), PasswordHash: "unused"}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	other := models.User{Email: "other-" + user.Email, PasswordHash: "unused"}
	if err := tx.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	const legumes = "Legumes and Legume Products"
	food := func(name, category string, kcal, protein, carbs, fat float64) models.Food {
		return models.Food{Name: name, FoodCategory: category, IsVerified: true,
			Nutrition: models.Macros{CaloriesKcal: kcal, ProteinG: protein, CarbsG: carbs, FatG: fat}}
	}
	foods := []models.Food{
		food("Qorvex lentil", legumes, 116, 9, 20, 0.4),
		food("Qorvex tofu", legumes, 144, 17.3, 2.8, 8.7),
		food("Qorvex chicken", "Poultry Products", 120, 22.5, 0, 2.6),
		food("Qorvex beans with pork", legumes, 94, 4.8, 15, 1.5),
		food("Qorvex egg white", "Dairy and Egg Products", 52, 10, 5, 3),
		food("Qorvex oil", "Fats and Oils", 884, 0, 0, 100),
		food("Qorvex shake", "", 100, 25, 3, 1),
		food("Qorvax seitan", legumes, 370, 75, 14, 1.9),
		food("Qorvex bar", legumes, 400, 50, 30, 10),
		food("Qorvex deleted bar", legumes, 400, 50, 30, 10),
	}
	foods[6].IsVerified, foods[6].OwnerUserID = false, &user.ID
	foods[8].IsVerified, foods[8].OwnerUserID = false, &other.ID
	foods[9].IsVerified, foods[9].OwnerUserID = false, &user.ID
	if err := tx.Create(&foods).Error; err != nil {
		t.Fatal(err)
	}
	if err := tx.Delete(&foods[9]).Error; err != nil {
		t.Fatal(err)
	}
	return user, foods
}

// fixtureNames keeps only the fixtures among found, in order, without the
// "Qorvex "/"Qorvax " prefix.
func fixtureNames(found, fixtures []models.Food) []string {
	ids := map[uint]string{}
	for _, f := range fixtures {
		ids[f.ID] = f.Name[len("Qorvex "):]
	}
	names := []string{}
	for _, f := range found {
		if name, ok := ids[f.ID]; ok {
			names = append(names, name)
		}
	}
	return names
}

func TestFoodSearchFilters(t *testing.T) {
	e := setup(t)
	tx := e.db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	user, fixtures := filterFixtures(t, tx)
	repo := repository.NewFoodRepository(tx)
	tags := func(t ...repository.DietTag) []repository.DietTag { return t }
	cases := []struct {
		name   string
		filter repository.FoodFilter
		limit  int
		want   []string
	}{
		{"relevance", repository.FoodFilter{}, 100,
			[]string{"beans with pork", "chicken", "egg white", "lentil", "oil", "tofu", "shake", "seitan"}},
		{"vegetarian", repository.FoodFilter{Tags: tags(repository.TagVegetarian)}, 100,
			[]string{"egg white", "lentil", "oil", "tofu", "seitan"}},
		{"high-protein", repository.FoodFilter{Tags: tags(repository.TagHighProtein)}, 100,
			[]string{"chicken", "egg white", "tofu", "shake", "seitan"}},
		{"low-fat", repository.FoodFilter{Tags: tags(repository.TagLowFat)}, 100,
			[]string{"beans with pork", "chicken", "egg white", "lentil", "shake", "seitan"}},
		{"low-carb", repository.FoodFilter{Tags: tags(repository.TagLowCarb)}, 100,
			[]string{"chicken", "egg white", "oil", "tofu", "shake"}},
		{"high-protein and vegetarian", repository.FoodFilter{Tags: tags(repository.TagHighProtein, repository.TagVegetarian)}, 100,
			[]string{"egg white", "tofu", "seitan"}},
		{"all tags", repository.FoodFilter{Tags: repository.DietTags}, 100,
			[]string{"egg white"}},
		{"max kcal 100", repository.FoodFilter{MaxKcal: 100}, 100,
			[]string{"beans with pork", "egg white"}},
		{"max kcal 100 and high-protein", repository.FoodFilter{MaxKcal: 100, Tags: tags(repository.TagHighProtein)}, 100,
			[]string{"egg white"}},
		{"sort protein", repository.FoodFilter{Sort: repository.SortProtein}, 100,
			[]string{"shake", "chicken", "tofu", "egg white", "lentil", "beans with pork", "oil", "seitan"}},
		{"sort calories", repository.FoodFilter{Sort: repository.SortCalories}, 100,
			[]string{"egg white", "beans with pork", "shake", "lentil", "chicken", "tofu", "oil", "seitan"}},
		{"filters apply before the limit", repository.FoodFilter{Tags: tags(repository.TagHighProtein)}, 2,
			[]string{"chicken", "egg white"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			found, err := repo.SearchFiltered(context.Background(), user.ID, "qorvex", tc.limit, tc.filter)
			if err != nil {
				t.Fatal(err)
			}
			if got := fixtureNames(found, fixtures); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
	// Search stays the unfiltered relevance search the Coach relies on.
	found, err := repo.Search(context.Background(), user.ID, "qorvex", 100)
	if err != nil {
		t.Fatal(err)
	}
	if got := fixtureNames(found, fixtures); !reflect.DeepEqual(got, cases[0].want) {
		t.Fatalf("Search: got %q", got)
	}
}

func TestFoodSearchSortTieBreak(t *testing.T) {
	e := setup(t)
	tx := e.db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	user, _ := filterFixtures(t, tx)
	foods := []models.Food{
		{Name: "Zentrol b", IsVerified: true, Nutrition: models.Macros{ProteinG: 20}},
		{Name: "Zentrol a", IsVerified: true, Nutrition: models.Macros{ProteinG: 20}},
		{Name: "Zentrol c", OwnerUserID: &user.ID, Nutrition: models.Macros{ProteinG: 20}},
	}
	if err := tx.Create(&foods).Error; err != nil {
		t.Fatal(err)
	}
	repo := repository.NewFoodRepository(tx)
	found, err := repo.SearchFiltered(context.Background(), user.ID, "zentrol", 100, repository.FoodFilter{Sort: repository.SortProtein})
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, f := range found {
		if strings.HasPrefix(f.Name, "Zentrol ") {
			got = append(got, f.Name)
		}
	}
	if want := []string{"Zentrol a", "Zentrol b", "Zentrol c"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("equal protein must fall back to verified, name: %q", got)
	}
	// Without a query (repository-level only) filters and sort still apply.
	found, err = repo.SearchFiltered(context.Background(), user.ID, "", 100,
		repository.FoodFilter{Sort: repository.SortProtein, Tags: []repository.DietTag{repository.TagHighProtein}})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) == 0 {
		t.Fatal("no high-protein foods without a query")
	}
	for i, f := range found {
		if f.Nutrition.ProteinG < repository.HighProteinMinG {
			t.Fatalf("%s has %.1f g protein", f.Name, f.Nutrition.ProteinG)
		}
		if i > 0 && f.Nutrition.ProteinG > found[i-1].Nutrition.ProteinG {
			t.Fatalf("protein not descending at %s", f.Name)
		}
	}
	// Punctuation-only input takes the literal path; every filter still composes.
	if _, err := repo.SearchFiltered(context.Background(), user.ID, "%_", 10,
		repository.FoodFilter{Sort: repository.SortCalories, Tags: repository.DietTags, MaxKcal: 500}); err != nil {
		t.Fatal(err)
	}
}

func TestFoodPrivateCategoryCannotBeSet(t *testing.T) {
	e := setup(t)
	tx := e.db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	user, _ := filterFixtures(t, tx)
	repo := repository.NewFoodRepository(tx)
	private := models.Food{Name: "Private category fixture", FoodCategory: "Legumes and Legume Products"}
	if err := repo.CreatePrivate(context.Background(), user.ID, &private); err != nil {
		t.Fatal(err)
	}
	var stored models.Food
	if err := tx.First(&stored, private.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.FoodCategory != "" {
		t.Fatalf("private food kept category %q", stored.FoodCategory)
	}
	if err := repo.UpdatePrivate(context.Background(), user.ID, private.ID,
		map[string]any{"name": "Private category fixture 2", "food_category": "Sweets"}); err != nil {
		t.Fatal(err)
	}
	if err := tx.First(&stored, private.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.FoodCategory != "" || stored.Name != "Private category fixture 2" {
		t.Fatalf("update set category: %+v", stored)
	}
}

func TestFoundationImportStoresCategory(t *testing.T) {
	e := setup(t)
	tx := e.db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()
	data := `{"FoundationFoods":[{"fdcId":9000000301,"description":"Category fixture","foodCategory":{"description":"Legumes and Legume Products"},"foodNutrients":[]}]}`
	if _, err := database.ImportFoundationFoods(tx, strings.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	var food models.Food
	if err := tx.Where("fdc_id = ?", 9000000301).First(&food).Error; err != nil {
		t.Fatal(err)
	}
	if food.FoodCategory != "Legumes and Legume Products" {
		t.Fatalf("category: %q", food.FoodCategory)
	}
	id := food.ID
	updated := strings.Replace(data, "Legumes and Legume Products", "Nut and Seed Products", 1)
	if _, err := database.ImportFoundationFoods(tx, strings.NewReader(updated)); err != nil {
		t.Fatal(err)
	}
	var foods []models.Food
	if err := tx.Where("fdc_id = ?", 9000000301).Find(&foods).Error; err != nil {
		t.Fatal(err)
	}
	if len(foods) != 1 || foods[0].ID != id || foods[0].FoodCategory != "Nut and Seed Products" {
		t.Fatalf("re-import must update the category in place: %+v", foods)
	}
}

func TestFoodSearchFiltersHTTP(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("filters"))
	word := fmt.Sprintf("plimzo%d", time.Now().UnixNano())
	const legumes = "Legumes and Legume Products"
	foods := []models.Food{
		{Name: word + " tofu", FoodCategory: legumes, IsVerified: true, Nutrition: models.Macros{CaloriesKcal: 144, ProteinG: 17.3, CarbsG: 2.8, FatG: 8.7}},
		{Name: word + " lentil", FoodCategory: legumes, IsVerified: true, Nutrition: models.Macros{CaloriesKcal: 116, ProteinG: 9, CarbsG: 20, FatG: 0.4}},
		{Name: word + " chicken", FoodCategory: "Poultry Products", IsVerified: true, Nutrition: models.Macros{CaloriesKcal: 120, ProteinG: 22.5, FatG: 2.6}},
		{Name: word + " seitan", FoodCategory: legumes, IsVerified: true, Nutrition: models.Macros{CaloriesKcal: 190, ProteinG: 25, CarbsG: 14, FatG: 1.9}},
		{Name: word + " curd", IsVerified: true, Nutrition: models.Macros{CaloriesKcal: 98, ProteinG: 11, CarbsG: 3, FatG: 4}},
	}
	if err := e.db.Create(&foods).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { e.db.Unscoped().Where("name LIKE ?", word+" %").Delete(&models.Food{}) })

	search := func(params string) []string {
		t.Helper()
		res, body := c.do("GET", "/api/foods?q="+word+params, nil)
		expectStatus(t, res, http.StatusOK, body)
		var names []string
		for _, f := range body["foods"].([]any) {
			if name := f.(map[string]any)["name"].(string); strings.HasPrefix(name, word+" ") {
				names = append(names, strings.TrimPrefix(name, word+" "))
			}
		}
		return names
	}
	if got, want := search("&sort=protein&tags=high-protein,vegetarian&maxKcal=200"), []string{"seitan", "tofu"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("filtered: got %q, want %q", got, want)
	}
	if got, want := search("&tags=vegetarian&tags=high-protein"), search("&tags=high-protein,vegetarian"); !reflect.DeepEqual(got, want) {
		t.Fatalf("repeated tags %q differ from comma form %q", got, want)
	}
	plain := search("")
	if want := []string{"chicken", "curd", "lentil", "seitan", "tofu"}; !reflect.DeepEqual(plain, want) {
		t.Fatalf("plain: got %q, want %q", plain, want)
	}
	if got := search("&sort=&tags=&maxKcal="); !reflect.DeepEqual(got, plain) {
		t.Fatalf("empty params: got %q, want %q", got, plain)
	}

	// foodCategory is in the JSON only for categorized foods.
	res, body := c.do("GET", "/api/foods?q="+word, nil)
	expectStatus(t, res, http.StatusOK, body)
	for _, f := range body["foods"].([]any) {
		food := f.(map[string]any)
		category, present := food["foodCategory"]
		switch food["name"] {
		case word + " tofu":
			if category != legumes {
				t.Errorf("tofu foodCategory = %v", category)
			}
		case word + " curd":
			if present {
				t.Errorf("curd has foodCategory %v", category)
			}
		}
	}

	const (
		sortMsg = "must be relevance, protein or calories"
		tagsMsg = "must be a comma-separated list of high-protein, vegetarian, low-fat, low-carb"
		kcalMsg = "must be a whole number between 1 and 1000"
	)
	for _, tc := range []struct{ params, key, msg string }{
		{"&sort=popular", "sort", sortMsg},
		{"&tags=vegan", "tags", tagsMsg},
		{"&tags=high-protein,", "tags", tagsMsg},
		{"&maxKcal=0", "maxKcal", kcalMsg},
		{"&maxKcal=1001", "maxKcal", kcalMsg},
		{"&maxKcal=99.5", "maxKcal", kcalMsg},
		{"&maxKcal=abc", "maxKcal", kcalMsg},
	} {
		res, body := c.do("GET", "/api/foods?q="+word+tc.params, nil)
		expectStatus(t, res, http.StatusBadRequest, body)
		fields, _ := body["error"].(map[string]any)["fields"].(map[string]any)
		if errorCode(body) != "validation_failed" || fields[tc.key] != tc.msg {
			t.Errorf("%s: body %v", tc.params, body)
		}
	}
	res, body = c.do("GET", "/api/foods?q=a&sort=x&maxKcal=0", nil)
	expectStatus(t, res, http.StatusBadRequest, body)
	fields, _ := body["error"].(map[string]any)["fields"].(map[string]any)
	for _, key := range []string{"q", "sort", "maxKcal"} {
		if fields[key] == nil {
			t.Errorf("fields missing %s: %v", key, fields)
		}
	}
}
