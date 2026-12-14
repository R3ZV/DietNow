// Package nutrition is the calorie engine: biometric validation, BMR/TDEE,
// goal-driven calorie adjustment and the macronutrient split (US-01..US-06).
//
// Everything here is a pure function of its inputs, so it is unit-tested
// without a database and reused unchanged by the HTTP handlers.
package nutrition

import (
	"fmt"
	"math"

	"github.com/dietnow/backend/internal/models"
)

// Validation bounds for biometric intake. Values outside are rejected as
// unrealistic (US-01 scenario 2: -10 kg and 600 kg must fail).
const (
	MinAge, MaxAge           = 13, 100
	MinHeightCM, MaxHeightCM = 100.0, 250.0
	MinWeightKG, MaxWeightKG = 30.0, 300.0
)

// Energy cost of a change in body weight, used to turn a weekly rate into a
// daily calorie adjustment.
//
//   - Gaining (bulk): ~5600 kcal per kg of lean-biased gain (muscle + some fat),
//     so the fixed +0.25 kg/week bulk is a +200 kcal/day surplus.
//   - Losing (cut): ~7700 kcal per kg of body fat.
const (
	BulkKcalPerKG = 5600.0
	CutKcalPerKG  = 7700.0
)

// Weekly rates are fixed per direction (US-03), inside the healthy
// 0.25-0.5 kg/week range, so an unrealistic pace cannot be configured: a lean
// bulk gains 0.25 kg/week and a cut loses 0.5 kg/week. The timeframe to the
// target follows from the weight difference.
const (
	BulkKGPerWeek = 0.25
	CutKGPerWeek  = 0.5
)

// WeeklyRate is the fixed planned change per week for a goal: + gain, - loss,
// 0 for maintenance.
func WeeklyRate(g models.Goal) float64 {
	switch g {
	case models.GoalBulk:
		return BulkKGPerWeek
	case models.GoalCut:
		return -CutKGPerWeek
	}
	return 0
}

// TimeframeWeeks is the whole number of weeks needed to go from current to
// target weight at the goal's fixed rate, e.g. +2.5 kg at 0.25 kg/week = 10.
// Zero for maintenance.
func TimeframeWeeks(g models.Goal, currentKG, targetKG float64) int {
	rate := WeeklyRate(g)
	if rate == 0 {
		return 0
	}
	// Round first so float noise (2.2000000001 kg) does not add a week.
	weeks := math.Ceil(round(math.Abs(targetKG-currentKG)/math.Abs(rate), 6))
	return int(math.Max(1, weeks))
}

// Daily calorie floors: a cut never targets less than this.
const (
	MinCaloriesFemale = 1200.0
	MinCaloriesMale   = 1500.0
)

// Macro split rules (US-06): grams per kg of current body weight; carbs take
// the remaining calories.
const (
	ProteinGPerKG = 2.0
	FatGPerKG     = 1.0
	KcalPerGProt  = 4.0
	KcalPerGCarb  = 4.0
	KcalPerGFat   = 9.0
)

var activityMultipliers = map[models.ActivityLevel]float64{
	models.ActivitySedentary: 1.2,
	models.ActivityLight:     1.375,
	models.ActivityModerate:  1.55,
	models.ActivityVery:      1.725,
	models.ActivityExtra:     1.9,
}

// ActivityMultiplier returns the TDEE multiplier for a level.
func ActivityMultiplier(a models.ActivityLevel) (float64, bool) {
	m, ok := activityMultipliers[a]
	return m, ok
}

// Calorie fractions in protein/carbohydrate/fat order. Vegetarian uses the balanced split.
var dietSplits = map[string][3]float64{
	"high-protein": {0.35, 0.40, 0.25},
	"balanced":     {0.25, 0.45, 0.30},
	"vegetarian":   {0.25, 0.45, 0.30},
	"low-carb":     {0.30, 0.20, 0.50},
}

// Input is the biometric intake plus goal configuration.
type Input struct {
	DietPreference  string
	Gender          models.Gender
	Age             int
	HeightCM        float64
	CurrentWeightKG float64
	ActivityLevel   models.ActivityLevel
	Goal            models.Goal
	TargetWeightKG  float64 // required for bulk/cut; ignored for maintain
}

// FieldErrors maps a JSON field name to a human-readable problem.
type FieldErrors map[string]string

func (f FieldErrors) Error() string { return fmt.Sprintf("invalid fields: %v", map[string]string(f)) }

// Validate checks the intake against realistic bounds and goal consistency.
// It returns nil or a FieldErrors keyed by the API's JSON field names.
func (in Input) Validate() error {
	errs := FieldErrors{}
	if _, ok := dietSplits[in.DietPreference]; in.DietPreference != "" && !ok {
		errs["dietPreference"] = "choose a supported diet preference"
	}
	if in.Gender != models.GenderMale && in.Gender != models.GenderFemale {
		errs["gender"] = "must be male or female"
	}
	if in.Age < MinAge || in.Age > MaxAge {
		errs["birthDate"] = fmt.Sprintf("age must be between %d and %d years", MinAge, MaxAge)
	}
	if !between(in.HeightCM, MinHeightCM, MaxHeightCM) {
		errs["heightCm"] = fmt.Sprintf("must be between %g and %g cm", MinHeightCM, MaxHeightCM)
	}
	if !between(in.CurrentWeightKG, MinWeightKG, MaxWeightKG) {
		errs["currentWeightKg"] = fmt.Sprintf("must be between %g and %g kg", MinWeightKG, MaxWeightKG)
	}
	if _, ok := activityMultipliers[in.ActivityLevel]; !ok {
		errs["activityLevel"] = "must be one of sedentary, light, moderate, very, extra"
	}

	switch in.Goal {
	case models.GoalMaintain:
		// Target is not used.
	case models.GoalBulk, models.GoalCut:
		if !between(in.TargetWeightKG, MinWeightKG, MaxWeightKG) {
			errs["targetWeightKg"] = fmt.Sprintf("must be between %g and %g kg", MinWeightKG, MaxWeightKG)
		} else if _, bad := errs["currentWeightKg"]; !bad {
			if in.Goal == models.GoalBulk && in.TargetWeightKG <= in.CurrentWeightKG {
				errs["targetWeightKg"] = "For a bulk goal, your target weight must be greater than your current weight."
			}
			if in.Goal == models.GoalCut && in.TargetWeightKG >= in.CurrentWeightKG {
				errs["targetWeightKg"] = "For a cut goal, your target weight must be lower than your current weight."
			}
		}
	default:
		errs["goal"] = "must be bulk, cut or maintain"
	}

	if len(errs) > 0 {
		return errs
	}
	return nil
}

// Targets is the engine output persisted on the profile.
type Targets struct {
	BMR                 float64  `json:"bmr"`
	TDEE                float64  `json:"tdee"`
	WeeklyRateKG        float64  `json:"weeklyRateKg"`        // signed: + gain, - loss
	TimeframeWeeks      int      `json:"timeframeWeeks"`      // derived: weeks to target at WeeklyRateKG
	DailyAdjustmentKcal float64  `json:"dailyAdjustmentKcal"` // signed surplus/deficit
	TargetCalories      float64  `json:"targetCalories"`
	TargetProteinG      float64  `json:"targetProteinG"`
	TargetCarbsG        float64  `json:"targetCarbsG"`
	TargetFatG          float64  `json:"targetFatG"`
	Warnings            []string `json:"warnings"`
}

// BMR is the Mifflin-St Jeor basal metabolic rate in kcal/day.
func BMR(g models.Gender, weightKG, heightCM float64, age int) float64 {
	base := 10*weightKG + 6.25*heightCM - 5*float64(age)
	if g == models.GenderMale {
		return base + 5
	}
	return base - 161
}

// Calculate validates the input and computes all targets. Calories are rounded
// to whole kcal and grams to one decimal.
func Calculate(in Input) (Targets, error) {
	if err := in.Validate(); err != nil {
		return Targets{}, err
	}
	t := Targets{Warnings: []string{}}

	bmr := BMR(in.Gender, in.CurrentWeightKG, in.HeightCM, in.Age)
	mult := activityMultipliers[in.ActivityLevel]
	t.BMR = math.Round(bmr)
	t.TDEE = math.Round(bmr * mult)

	t.WeeklyRateKG = WeeklyRate(in.Goal)
	t.TimeframeWeeks = TimeframeWeeks(in.Goal, in.CurrentWeightKG, in.TargetWeightKG)
	switch in.Goal {
	case models.GoalBulk:
		t.DailyAdjustmentKcal = math.Round(t.WeeklyRateKG * BulkKcalPerKG / 7)
	case models.GoalCut:
		t.DailyAdjustmentKcal = math.Round(t.WeeklyRateKG * CutKcalPerKG / 7)
	}

	t.TargetCalories = t.TDEE + t.DailyAdjustmentKcal
	floor := MinCaloriesFemale
	if in.Gender == models.GenderMale {
		floor = MinCaloriesMale
	}
	if t.TargetCalories < floor {
		t.TargetCalories = floor
		t.Warnings = append(t.Warnings, fmt.Sprintf(
			"Your daily target was raised to the %.0f kcal safety minimum.", floor))
	}

	if split, ok := dietSplits[in.DietPreference]; ok {
		t.TargetProteinG = round(t.TargetCalories*split[0]/KcalPerGProt, 1)
		t.TargetCarbsG = round(t.TargetCalories*split[1]/KcalPerGCarb, 1)
		t.TargetFatG = round(t.TargetCalories*split[2]/KcalPerGFat, 1)
	} else {
		// Profiles created before diet presets retain their weight-based targets.
		t.TargetProteinG, t.TargetCarbsG, t.TargetFatG = MacroSplit(t.TargetCalories, in.CurrentWeightKG)
	}
	return t, nil
}

// MacroSplit allocates protein and fat per kg of body weight and gives the
// remaining calories to carbohydrates. If protein and fat alone would exceed
// the calorie budget, both are scaled down proportionally and carbs are 0, so
// the macros always add up to the calorie target.
func MacroSplit(calories, weightKG float64) (proteinG, carbsG, fatG float64) {
	proteinG = ProteinGPerKG * weightKG
	fatG = FatGPerKG * weightKG
	pfKcal := proteinG*KcalPerGProt + fatG*KcalPerGFat
	if pfKcal > calories {
		scale := calories / pfKcal
		return round(proteinG*scale, 1), 0, round(fatG*scale, 1)
	}
	carbsG = (calories - pfKcal) / KcalPerGCarb
	return round(proteinG, 1), round(carbsG, 1), round(fatG, 1)
}

// GoalTolerance is how close current and target weight must be (in kg) to
// count as reached, so a 74.98 kg reading against a 75 kg target is Maintain.
const GoalTolerance = 0.05

// DeduceGoal derives the physique goal from current vs target weight (US-20):
// a higher target is a bulk, a lower one a cut, and a reached target is
// maintenance. Settings never lets the user choose the goal directly.
func DeduceGoal(currentKG, targetKG float64) models.Goal {
	switch diff := targetKG - currentKG; {
	case diff > GoalTolerance:
		return models.GoalBulk
	case diff < -GoalTolerance:
		return models.GoalCut
	default:
		return models.GoalMaintain
	}
}

// AgeOn returns the age in whole years on a given day.
func AgeOn(birth, today models.LocalDate) int {
	age := today.Year - birth.Year
	if today.Month < birth.Month || (today.Month == birth.Month && today.Day < birth.Day) {
		age--
	}
	return age
}

// Portion bounds for logging a food (US-10).
const (
	MinPortionG = 0.0 // exclusive
	MaxPortionG = 2000.0
)

// ValidPortion reports whether grams is a loggable portion: > 0 and <= 2000.
func ValidPortion(grams float64) bool {
	return !math.IsNaN(grams) && grams > MinPortionG && grams <= MaxPortionG
}

// Scale returns per-100g macros scaled to a portion, rounded to one decimal.
func Scale(per100 models.Macros, grams float64) models.NutritionSnapshot {
	k := grams / 100
	return models.NutritionSnapshot{
		CaloriesKcal: round(per100.CaloriesKcal*k, 1),
		ProteinG:     round(per100.ProteinG*k, 1),
		CarbsG:       round(per100.CarbsG*k, 1),
		FatG:         round(per100.FatG*k, 1),
	}
}

// Round rounds v to the given number of decimals.
func Round(v float64, decimals int) float64 { return round(v, decimals) }

func round(v float64, decimals int) float64 {
	p := math.Pow(10, float64(decimals))
	return math.Round(v*p) / p
}

func between(v, lo, hi float64) bool {
	return !math.IsNaN(v) && v >= lo && v <= hi
}
