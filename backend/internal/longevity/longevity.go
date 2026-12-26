package longevity

import (
	"math"
	"sort"

	"github.com/dietnow/backend/internal/models"
)

type Kind string

const (
	KindTarget Kind = "target"
	KindLimit  Kind = "limit"
)

type Status string

const (
	StatusMet  Status = "met"
	StatusNear Status = "near"
	StatusLow  Status = "low"
	StatusOK   Status = "ok"
	StatusHigh Status = "high"
)

const (
	NearThreshold       = 70.0
	HighComplianceScore = 75.0
	ModerateCompliance  = 50.0
)

type Nutrient struct {
	Key      string
	Label    string
	Unit     string
	Target   float64
	Kind     Kind
	Blurb    string
	Research string
	Foods    []string
	amount   func(Portion) float64
}

var Catalog = []Nutrient{
	{
		Key: "fiber", Label: "Fiber", Unit: "g", Target: 30, Kind: KindTarget,
		Blurb:    "Gut health, satiety",
		Research: "Eating 25–29 g of fiber a day is linked to 15–30% lower all-cause and cardiovascular mortality (Reynolds et al., Lancet 2019).",
		Foods:    []string{"lentils", "oats", "raspberries", "chia seeds"},
		amount:   func(p Portion) float64 { return p.Per100g.FiberG },
	},
	{
		Key: "omega3", Label: "Omega-3", Unit: "g", Target: 1.6, Kind: KindTarget,
		Blurb:    "EPA + DHA + ALA",
		Research: "A higher omega-3 index is associated with lower all-cause mortality (Harris et al., Nature Communications 2021).",
		Foods:    []string{"salmon", "sardines", "walnuts", "ground flaxseed"},
		amount:   func(p Portion) float64 { return p.Per100g.Omega3G },
	},
	{
		Key: "vitaminD", Label: "Vitamin D", Unit: "IU", Target: 600, Kind: KindTarget,
		Blurb:    "Bone & immune health",
		Research: "Low vitamin D status is associated with higher all-cause mortality (Gaksch et al., PLoS One 2017).",
		Foods:    []string{"salmon", "sardines", "eggs", "fortified milk"},
		amount:   func(p Portion) float64 { return p.Per100g.VitaminDUG * 40 },
	},
	{
		Key: "magnesium", Label: "Magnesium", Unit: "mg", Target: 400, Kind: KindTarget,
		Blurb:    "Most adults run low",
		Research: "Each extra 100 mg of magnesium a day is linked to lower risk of stroke, heart failure and diabetes (Fang et al., BMC Medicine 2016).",
		Foods:    []string{"pumpkin seeds", "almonds", "spinach", "black beans"},
		amount:   func(p Portion) float64 { return p.Per100g.MagnesiumMG },
	},
	{
		Key: "potassium", Label: "Potassium", Unit: "mg", Target: 3400, Kind: KindTarget,
		Blurb:    "Blood pressure",
		Research: "Higher potassium intake lowers blood pressure and stroke risk (Aburto et al., BMJ 2013).",
		Foods:    []string{"potatoes", "white beans", "bananas", "spinach"},
		amount:   func(p Portion) float64 { return p.Per100g.PotassiumMG },
	},
	{
		Key: "vitaminC", Label: "Vitamin C", Unit: "mg", Target: 90, Kind: KindTarget,
		Blurb:    "Antioxidant",
		Research: "Higher vitamin C intake is associated with lower cardiovascular and all-cause mortality (Aune et al., AJCN 2018).",
		Foods:    []string{"bell peppers", "kiwi", "oranges", "broccoli"},
		amount:   func(p Portion) float64 { return p.Per100g.VitaminCMG },
	},
	{
		Key: "vitaminK", Label: "Vitamin K", Unit: "µg", Target: 120, Kind: KindTarget,
		Blurb:    "Heart & bone health",
		Research: "Higher vitamin K1 intake is linked to lower atherosclerotic cardiovascular disease risk (Bellinge et al., JAHA 2021).",
		Foods:    []string{"kale", "spinach", "broccoli", "Brussels sprouts"},
		amount:   func(p Portion) float64 { return p.Per100g.VitaminKUG },
	},
	{
		// Target: the intake above which mortality was lowest in the InCHIANTI cohort.
		Key: "polyphenols", Label: "Polyphenols", Unit: "mg", Target: 650, Kind: KindTarget,
		Blurb:    "Berries, EVOO, greens",
		Research: "Older adults eating more than 650 mg of polyphenols a day had about 30% lower all-cause mortality than those under 500 mg (Zamora-Ros et al., Journal of Nutrition 2013).",
		Foods:    []string{"blueberries", "strawberries", "broccoli", "extra virgin olive oil"},
		amount:   func(p Portion) float64 { return p.PolyphenolsMG },
	},
	{
		Key: "sodium", Label: "Sodium", Unit: "mg", Target: 2300, Kind: KindLimit,
		Blurb:    "Keep under the daily limit",
		Research: "Cutting sodium lowers blood pressure and cardiovascular events (He et al., BMJ 2013).",
		Foods:    []string{"fresh instead of processed foods", "herbs instead of salt"},
		amount:   func(p Portion) float64 { return p.Per100g.SodiumMG },
	},
}

var DefaultDashboard = []string{"fiber", "omega3", "vitaminD", "magnesium"}

// Portion is an amount of one food; both nutrient fields are per 100 g.
type Portion struct {
	Per100g       models.Micros
	PolyphenolsMG float64
	Grams         float64
}

type Intake map[string]float64

func Sum(portions []Portion) Intake {
	out := Intake{}
	for _, n := range Catalog {
		out[n.Key] = 0
	}
	for _, p := range portions {
		k := p.Grams / 100
		for _, n := range Catalog {
			out[n.Key] += n.amount(p) * k
		}
	}
	return out
}

type Metric struct {
	Key      string   `json:"key"`
	Label    string   `json:"label"`
	Unit     string   `json:"unit"`
	Kind     Kind     `json:"kind"`
	Consumed float64  `json:"consumed"`
	Target   float64  `json:"target"`
	Percent  float64  `json:"percent"`
	Status   Status   `json:"status"`
	Blurb    string   `json:"blurb"`
	Research string   `json:"research"`
	Foods    []string `json:"foods"`
}

type Compliance struct {
	Score float64 `json:"score"`
	Level string  `json:"level"`
}

type Report struct {
	Metrics    []Metric   `json:"metrics"`
	Gaps       []string   `json:"gaps"`
	Compliance Compliance `json:"compliance"`
}

func statusFor(n Nutrient, percent float64) Status {
	if n.Kind == KindLimit {
		if percent > 100 {
			return StatusHigh
		}
		return StatusOK
	}
	switch {
	case percent >= 100:
		return StatusMet
	case percent >= NearThreshold:
		return StatusNear
	default:
		return StatusLow
	}
}

func round(v float64, decimals int) float64 {
	p := math.Pow(10, float64(decimals))
	return math.Round(v*p) / p
}

func Analyze(in Intake) Report {
	r := Report{Metrics: make([]Metric, 0, len(Catalog)), Gaps: []string{}}
	var total float64
	var counted int
	type gap struct {
		key     string
		percent float64
	}
	var gaps []gap
	for _, n := range Catalog {
		consumed := in[n.Key]
		percent := consumed / n.Target * 100
		m := Metric{
			Key: n.Key, Label: n.Label, Unit: n.Unit, Kind: n.Kind,
			Consumed: round(consumed, 1), Target: n.Target, Percent: round(percent, 0),
			Status: statusFor(n, percent), Blurb: n.Blurb, Research: n.Research, Foods: n.Foods,
		}
		r.Metrics = append(r.Metrics, m)
		if n.Kind == KindTarget {
			total += math.Min(percent, 100)
			counted++
			if m.Status == StatusLow {
				gaps = append(gaps, gap{n.Key, percent})
			}
		}
	}
	sort.SliceStable(gaps, func(i, j int) bool { return gaps[i].percent < gaps[j].percent })
	for _, g := range gaps {
		r.Gaps = append(r.Gaps, g.key)
	}
	score := round(total/float64(counted), 0)
	level := "low"
	switch {
	case score >= HighComplianceScore:
		level = "high"
	case score >= ModerateCompliance:
		level = "moderate"
	}
	r.Compliance = Compliance{Score: score, Level: level}
	return r
}

type WeeklyMetric struct {
	Key            string  `json:"key"`
	Label          string  `json:"label"`
	Unit           string  `json:"unit"`
	Kind           Kind    `json:"kind"`
	AverageDaily   float64 `json:"averageDaily"`
	Target         float64 `json:"target"`
	AveragePercent float64 `json:"averagePercent"`
	Status         Status  `json:"status"`
	Note           string  `json:"note"`
}

func Weekly(days []Intake) []WeeklyMetric {
	out := make([]WeeklyMetric, 0, len(Catalog))
	for _, n := range Catalog {
		var sum float64
		for _, d := range days {
			sum += d[n.Key]
		}
		avg := 0.0
		if len(days) > 0 {
			avg = sum / float64(len(days))
		}
		percent := avg / n.Target * 100
		status := statusFor(n, percent)
		note := ""
		if len(days) == 0 {
			status = ""
		} else if status == StatusLow {
			note = "Low in your diet this week"
		} else if status == StatusHigh {
			note = "High in your diet this week"
		}
		out = append(out, WeeklyMetric{
			Key: n.Key, Label: n.Label, Unit: n.Unit, Kind: n.Kind,
			AverageDaily: round(avg, 1), Target: n.Target, AveragePercent: round(percent, 0),
			Status: status, Note: note,
		})
	}
	return out
}
