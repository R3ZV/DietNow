package openfoodfacts

import "testing"

func TestNormalizeBarcode(t *testing.T) {
	for _, c := range []struct {
		name, in, want string
		ok             bool
	}{
		{"EAN-13", "3017620422003", "3017620422003", true},
		{"spaces are ignored", " 3017620 422003 ", "3017620422003", true},
		{"UPC-A is padded to EAN-13", "737628064502", "0737628064502", true},
		{"GTIN-14 with a leading zero is the same product", "03017620422003", "3017620422003", true},
		{"EAN-8 stays eight digits", "20724696", "20724696", true},
		{"UPC-E is expanded", "04252614", "0042100005264", true},
		{"wrong check digit", "3017620422004", "", false},
		{"too short", "1234567", "", false},
		{"too long", "123456789012345", "", false},
		{"unsupported length", "1234567890", "", false},
		{"letters", "30176204220ab", "", false},
		{"path characters", "../../3017620", "", false},
		{"all zeros", "0000000000000", "", false},
		{"empty", "", "", false},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, ok := NormalizeBarcode(c.in)
			if got != c.want || ok != c.ok {
				t.Errorf("NormalizeBarcode(%q) = %q, %v; want %q, %v", c.in, got, ok, c.want, c.ok)
			}
		})
	}
}
