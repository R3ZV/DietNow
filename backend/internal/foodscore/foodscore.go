// Package foodscore scores foods and meals for longevity on a 0-100 scale.
// It is pure Go with no database access: a curated catalog of foods with
// hand-written breakdowns, a deterministic nutrient-based fallback for
// everything else, and a dampened calorie-weighted meal score.
package foodscore

import (
	"strings"
	"unicode"

	"github.com/dietnow/backend/internal/models"
)

// Tier is the colour band of a score.
type Tier string

const (
	TierGreen  Tier = "green"
	TierYellow Tier = "yellow"
	TierRed    Tier = "red"
)

// TierOf maps a score to its tier.
func TierOf(score int) Tier {
	switch {
	case score >= 70:
		return TierGreen
	case score >= 40:
		return TierYellow
	default:
		return TierRed
	}
}

// NormalizeName lower-cases s, collapses every run of non-letter, non-digit
// characters into one space and trims the result.
func NormalizeName(s string) string {
	words := strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	return strings.Join(words, " ")
}

// Component is one signed line of a score breakdown.
type Component struct {
	Label  string `json:"label"`
	Points int    `json:"points"`
}

// TagKind says whether a tag is good or bad news.
type TagKind string

const (
	TagPositive TagKind = "positive"
	TagNegative TagKind = "negative"
)

// Tag is a short reason label shown next to a score.
type Tag struct {
	Label string  `json:"label"`
	Kind  TagKind `json:"kind"`
}

// Entry is one food on the curated longevity list.
type Entry struct {
	Key        string      // stable kebab-case slug, e.g. "evoo"
	Name       string      // display name for comparisons
	Category   string      // informational only
	FDCIDs     []int64     // USDA Foundation IDs mapping to this entry
	Aliases    []string    // normalized names of global foods without an FDC id
	Components []Component // score = sum of Points
	Tags       []Tag
	Note       string // one-sentence science note
	CompareTo  string // key of another entry
}

// Score is the sum of the component points.
func (e Entry) Score() int {
	total := 0
	for _, c := range e.Components {
		total += c.Points
	}
	return total
}

// Match finds the curated entry for a food: first by USDA FDC id, then, for
// global foods only, by normalized name alias. Private foods never match.
func Match(f models.Food) (Entry, bool) {
	if f.FDCID != nil {
		if i, ok := byFDCID[*f.FDCID]; ok {
			return catalog[i].clone(), true
		}
	}
	if f.OwnerUserID == nil {
		if i, ok := byAlias[NormalizeName(f.Name)]; ok {
			return catalog[i].clone(), true
		}
	}
	return Entry{}, false
}

// Indexes into catalog, built once at start-up.
var byKey, byAlias, byFDCID = indexCatalog()

func indexCatalog() (keys, aliases map[string]int, ids map[int64]int) {
	keys, aliases, ids = map[string]int{}, map[string]int{}, map[int64]int{}
	for i, e := range catalog {
		keys[e.Key] = i
		for _, a := range e.Aliases {
			aliases[a] = i
		}
		for _, id := range e.FDCIDs {
			ids[id] = i
		}
	}
	return keys, aliases, ids
}

func (e Entry) clone() Entry {
	e.FDCIDs = append([]int64(nil), e.FDCIDs...)
	e.Aliases = append([]string(nil), e.Aliases...)
	e.Components = append([]Component(nil), e.Components...)
	e.Tags = append([]Tag(nil), e.Tags...)
	return e
}

// Catalog returns a deep copy of the curated list, in catalog order.
func Catalog() []Entry {
	out := make([]Entry, len(catalog))
	for i, e := range catalog {
		out[i] = e.clone()
	}
	return out
}

// Lookup returns a copy of the entry with the given key.
func Lookup(key string) (Entry, bool) {
	i, ok := byKey[key]
	if !ok {
		return Entry{}, false
	}
	return catalog[i].clone(), true
}
