package coach

import (
	"strings"
	"testing"
)

func TestSystemPromptFridgeRules(t *testing.T) {
	for _, rule := range []string{
		"use only those, plus salt, spices, oil, water or vinegar",
		"as onHand, in the user's own words",
		"ask what they have and call no tool",
		"name one to three foods to add",
	} {
		if !strings.Contains(SystemPrompt, rule) {
			t.Errorf("SystemPrompt is missing %q", rule)
		}
	}
}

func TestSystemPromptGapRules(t *testing.T) {
	for _, rule := range []string{"longevity gaps", "never invent a score"} {
		if !strings.Contains(SystemPrompt, rule) {
			t.Errorf("SystemPrompt is missing %q", rule)
		}
	}
}
