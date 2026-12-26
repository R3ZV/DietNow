package httpapi

import (
	"errors"
	"net/http"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/repository"
)

type healthspanWeek struct {
	From       models.LocalDate         `json:"from"`
	To         models.LocalDate         `json:"to"`
	DaysLogged int                      `json:"daysLogged"`
	Metrics    []longevity.WeeklyMetric `json:"metrics"`
}

type healthspanResponse struct {
	Date             models.LocalDate `json:"date"`
	FoodsLogged      int              `json:"foodsLogged"`
	DefaultDashboard []string         `json:"defaultDashboard"`
	longevity.Report
	Week healthspanWeek `json:"week"`
}

func (s *server) healthspan(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	profile, err := s.profiles.Get(r.Context(), user.ID)
	if err != nil && !errors.Is(err, repository.ErrNotFound) {
		s.internalError(w, "load profile", err)
		return
	}

	var day models.LocalDate
	if raw := r.URL.Query().Get("date"); raw != "" {
		if day, err = models.ParseLocalDate(raw); err != nil {
			WriteValidationError(w, map[string]string{"date": "format YYYY-MM-DD"})
			return
		}
	} else {
		day = models.TodayIn(profile.Location())
	}

	from := day.AddDays(-6)
	entries, err := s.meals.ListRangeWithFood(r.Context(), user.ID, from, day)
	if err != nil {
		s.internalError(w, "list meals", err)
		return
	}

	byDay := map[models.LocalDate][]longevity.Portion{}
	for _, e := range entries {
		portion := longevity.Portion{Grams: e.PortionGrams}
		if e.Food != nil {
			portion = longevity.PortionOf(*e.Food, e.PortionGrams)
		}
		byDay[e.ConsumedOn] = append(byDay[e.ConsumedOn], portion)
	}

	week := make([]longevity.Intake, 0, len(byDay))
	for d := from; d != day.AddDays(1); d = d.AddDays(1) {
		if portions, ok := byDay[d]; ok {
			week = append(week, longevity.Sum(portions))
		}
	}

	WriteJSON(w, http.StatusOK, healthspanResponse{
		Date:             day,
		FoodsLogged:      len(byDay[day]),
		DefaultDashboard: longevity.DefaultDashboard,
		Report:           longevity.Analyze(longevity.Sum(byDay[day])),
		Week: healthspanWeek{
			From: from, To: day, DaysLogged: len(week),
			Metrics: longevity.Weekly(week),
		},
	})
}
