package formula

import (
	"math"
	"strings"
	"testing"
)

func TestNormalizeAndHungarianFormula(t *testing.T) {
	if got := NormalizeIdentifier("Egységár (Ft)"); got != "egysegarft" {
		t.Fatalf("NormalizeIdentifier = %q", got)
	}
	vars := map[string]float64{
		NormalizeIdentifier("Mennyiség"): 4,
		NormalizeIdentifier("Egységár"):  1250,
		NormalizeIdentifier("Áfa kulcs"): 0.27,
	}
	got, err := Evaluate("mennyiseg * egysegar * (1 + [Áfa kulcs])", vars)
	if err != nil {
		t.Fatalf("Evaluate failed: %v", err)
	}
	want := 4 * 1250 * 1.27
	if math.Abs(got-want) > 1e-6 {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestFunctionsAndPrecedence(t *testing.T) {
	cases := []struct {
		expr string
		want float64
	}{
		{"2 + 3 * 4", 14},
		{"(2 + 3) * 4", 20},
		{"2 ^ 3 ^ 2", 512},
		{"-5 + 12", 7},
		{"SUM(1, 2, 3, 4)", 10},
		{"AVG(10, 20, 30)", 20},
		{"MIN(7, 2, 9)", 2},
		{"MAX(7, 2, 9)", 9},
		{"ROUND(3.14159, 2)", 3.14},
		{"FLOOR(2.9)", 2},
		{"CEIL(2.1)", 3},
		{"ABS(-42.5)", 42.5},
		{"IF(10 > 5, 100, 200)", 100},
		{"IF(10 <= 5, 100, 200)", 200},
		{"COALESCE(0, 0, 15, 20)", 15},
		{"10 % 3", 1},
		{"ROUND(SUM(1; 2; 3) / 4; 2)", 1.5},
	}
	for _, tc := range cases {
		got, err := Evaluate(tc.expr, nil)
		if err != nil {
			t.Errorf("Evaluate(%q) error: %v", tc.expr, err)
			continue
		}
		if math.Abs(got-tc.want) > 1e-6 {
			t.Errorf("Evaluate(%q) = %v, want %v", tc.expr, got, tc.want)
		}
	}
}

func TestValidateAndErrors(t *testing.T) {
	if err := Validate("mennyiseg * egysegar", []string{"Mennyiség", "Egységár"}); err != nil {
		t.Fatalf("unexpected Validate error: %v", err)
	}
	if err := Validate("mennyiseg * ismeretlen", []string{"Mennyiség"}); err == nil {
		t.Fatal("expected error for unknown field")
	}
	if _, err := Evaluate("10 / 0", nil); err == nil || !strings.Contains(err.Error(), "nullával") {
		t.Fatalf("expected division by zero error, got %v", err)
	}
	if _, ok, err := EvaluateExpressionString("= 6 * 7", nil); err != nil || !ok {
		t.Fatalf("expected expression string to evaluate, ok=%v err=%v", ok, err)
	}
	if _, ok, err := EvaluateExpressionString("42", nil); err != nil || ok {
		t.Fatalf("expected non-formula string to be skipped, ok=%v err=%v", ok, err)
	}
	if err := Validate("2 + (3 * 4", nil); err == nil {
		t.Fatal("expected unmatched paren error")
	}
}
