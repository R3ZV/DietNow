package openfoodfacts

import "strings"

// NormalizeBarcode validates a product barcode (EAN-8, EAN-13, UPC-A, UPC-E or
// GTIN-14 with a leading zero) and returns the form Open Food Facts stores:
// 13 digits, or 8 for EAN-8. Spaces are ignored; the check digit must match.
func NormalizeBarcode(raw string) (string, bool) {
	code := strings.ReplaceAll(raw, " ", "")
	if strings.Trim(code, "0123456789") != "" || strings.Trim(code, "0") == "" {
		return "", false
	}
	switch len(code) {
	case 8:
		if validCheckDigit(code) {
			return code, true // EAN-8
		}
		code = "0" + expandUPCE(code)
	case 12:
		code = "0" + code
	case 13:
	case 14:
		if code[0] == '0' {
			code = code[1:]
		}
	default:
		return "", false
	}
	if !validCheckDigit(code) {
		return "", false
	}
	return code, true
}

// validCheckDigit applies the GS1 checksum: from the right, digits weigh
// 1, 3, 1, 3, … and the sum must be a multiple of ten.
func validCheckDigit(code string) bool {
	sum := 0
	for i := range code {
		d := int(code[len(code)-1-i] - '0')
		if i%2 == 1 {
			d *= 3
		}
		sum += d
	}
	return sum%10 == 0
}

// expandUPCE turns an 8-digit zero-suppressed UPC-E into its 12-digit UPC-A.
func expandUPCE(c string) string {
	number, d, check := c[:1], c[1:7], c[7:]
	switch last := d[5]; last {
	case '0', '1', '2':
		return number + d[:2] + string(last) + "0000" + d[2:5] + check
	case '3':
		return number + d[:3] + "00000" + d[3:5] + check
	case '4':
		return number + d[:4] + "00000" + d[4:5] + check
	default:
		return number + d[:5] + "0000" + string(last) + check
	}
}
