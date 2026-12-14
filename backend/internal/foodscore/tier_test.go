package foodscore

import "testing"

func TestTierOf_Boundaries(t *testing.T) {
	cases := []struct {
		score int
		want  Tier
	}{
		{100, TierGreen}, {70, TierGreen},
		{69, TierYellow}, {40, TierYellow},
		{39, TierRed}, {0, TierRed},
	}
	for _, c := range cases {
		if got := TierOf(c.score); got != c.want {
			t.Errorf("TierOf(%d) = %q, want %q", c.score, got, c.want)
		}
	}
}
