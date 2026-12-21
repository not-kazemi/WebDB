package formula

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"
)

// NormalizeIdentifier converts a field name or formula identifier into a canonical lookup key
// by lowercasing, stripping Hungarian diacritics, and removing spaces, underscores, and hyphens.
func NormalizeIdentifier(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(name)) {
		switch r {
		case 'á', 'à', 'â', 'ä', 'ã', 'å':
			b.WriteByte('a')
		case 'é', 'è', 'ê', 'ë':
			b.WriteByte('e')
		case 'í', 'ì', 'î', 'ï':
			b.WriteByte('i')
		case 'ó', 'ò', 'ô', 'ö', 'ő', 'õ':
			b.WriteByte('o')
		case 'ú', 'ù', 'û', 'ü', 'ű':
			b.WriteByte('u')
		case ' ', '\t', '_', '-':
			continue
		default:
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				b.WriteRune(r)
			}
		}
	}
	return b.String()
}

type tokenKind int

const (
	tokEOF tokenKind = iota
	tokNumber
	tokIdent
	tokPlus
	tokMinus
	tokStar
	tokSlash
	tokPercent
	tokCaret
	tokLParen
	tokRParen
	tokComma
	tokEq
	tokNeq
	tokLt
	tokLte
	tokGt
	tokGte
)

type token struct {
	kind tokenKind
	text string
	num  float64
}

func tokenize(input string) ([]token, error) {
	var tokens []token
	runes := []rune(input)
	n := len(runes)
	i := 0

	for i < n {
		r := runes[i]
		if unicode.IsSpace(r) {
			i++
			continue
		}
		if r == '[' {
			end := i + 1
			for end < n && runes[end] != ']' {
				end++
			}
			if end >= n {
				return nil, errors.New("lezáratlan szögletes zárójel a képletben")
			}
			name := strings.TrimSpace(string(runes[i+1 : end]))
			if name == "" {
				return nil, errors.New("üres mezőhivatkozás a képletben")
			}
			tokens = append(tokens, token{kind: tokIdent, text: name})
			i = end + 1
			continue
		}
		if unicode.IsDigit(r) || (r == '.' && i+1 < n && unicode.IsDigit(runes[i+1])) {
			start := i
			hasDot := false
			for i < n && (unicode.IsDigit(runes[i]) || runes[i] == '.' || runes[i] == ',') {
				if runes[i] == ',' {
					// Treat comma as decimal separator when not followed by whitespace (argument separator).
					if i+1 < n && unicode.IsDigit(runes[i+1]) && !hasDot {
						hasDot = true
						i++
						continue
					}
					break
				}
				if runes[i] == '.' {
					if hasDot {
						break
					}
					hasDot = true
				}
				i++
			}
			raw := strings.ReplaceAll(string(runes[start:i]), ",", ".")
			val, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				return nil, fmt.Errorf("érvénytelen szám a képletben: %s", raw)
			}
			tokens = append(tokens, token{kind: tokNumber, text: raw, num: val})
			continue
		}
		if unicode.IsLetter(r) || r == '_' {
			start := i
			for i < n && (unicode.IsLetter(runes[i]) || unicode.IsDigit(runes[i]) || runes[i] == '_') {
				i++
			}
			tokens = append(tokens, token{kind: tokIdent, text: string(runes[start:i])})
			continue
		}

		switch r {
		case '+':
			tokens = append(tokens, token{kind: tokPlus, text: "+"})
			i++
		case '-':
			tokens = append(tokens, token{kind: tokMinus, text: "-"})
			i++
		case '*':
			tokens = append(tokens, token{kind: tokStar, text: "*"})
			i++
		case '/':
			tokens = append(tokens, token{kind: tokSlash, text: "/"})
			i++
		case '%':
			tokens = append(tokens, token{kind: tokPercent, text: "%"})
			i++
		case '^':
			tokens = append(tokens, token{kind: tokCaret, text: "^"})
			i++
		case '(':
			tokens = append(tokens, token{kind: tokLParen, text: "("})
			i++
		case ')':
			tokens = append(tokens, token{kind: tokRParen, text: ")"})
			i++
		case ',':
			tokens = append(tokens, token{kind: tokComma, text: ","})
			i++
		case ';':
			// Support Hungarian Excel-style semicolon argument separator.
			tokens = append(tokens, token{kind: tokComma, text: ";"})
			i++
		case '=':
			if i+1 < n && runes[i+1] == '=' {
				tokens = append(tokens, token{kind: tokEq, text: "=="})
				i += 2
			} else {
				tokens = append(tokens, token{kind: tokEq, text: "="})
				i++
			}
		case '!':
			if i+1 < n && runes[i+1] == '=' {
				tokens = append(tokens, token{kind: tokNeq, text: "!="})
				i += 2
			} else {
				return nil, errors.New("váratlan '!' karakter a képletben")
			}
		case '<':
			if i+1 < n && runes[i+1] == '=' {
				tokens = append(tokens, token{kind: tokLte, text: "<="})
				i += 2
			} else if i+1 < n && runes[i+1] == '>' {
				tokens = append(tokens, token{kind: tokNeq, text: "<>"})
				i += 2
			} else {
				tokens = append(tokens, token{kind: tokLt, text: "<"})
				i++
			}
		case '>':
			if i+1 < n && runes[i+1] == '=' {
				tokens = append(tokens, token{kind: tokGte, text: ">="})
				i += 2
			} else {
				tokens = append(tokens, token{kind: tokGt, text: ">"})
				i++
			}
		default:
			return nil, fmt.Errorf("ismeretlen karakter a képletben: %q", r)
		}
	}

	tokens = append(tokens, token{kind: tokEOF})
	return tokens, nil
}

type parser struct {
	tokens   []token
	pos      int
	vars     map[string]float64
	validate bool
	known    map[string]struct{}
}

func (p *parser) peek() token {
	return p.tokens[p.pos]
}

func (p *parser) next() token {
	tok := p.tokens[p.pos]
	if p.pos < len(p.tokens)-1 {
		p.pos++
	}
	return tok
}

func (p *parser) parseComparison() (float64, error) {
	left, err := p.parseAddSub()
	if err != nil {
		return 0, err
	}
	for {
		tok := p.peek()
		switch tok.kind {
		case tokEq, tokNeq, tokLt, tokLte, tokGt, tokGte:
			p.next()
			right, err := p.parseAddSub()
			if err != nil {
				return 0, err
			}
			if p.validate {
				continue
			}
			var res bool
			switch tok.kind {
			case tokEq:
				res = math.Abs(left-right) < 1e-12
			case tokNeq:
				res = math.Abs(left-right) >= 1e-12
			case tokLt:
				res = left < right
			case tokLte:
				res = left <= right
			case tokGt:
				res = left > right
			case tokGte:
				res = left >= right
			}
			if res {
				left = 1
			} else {
				left = 0
			}
		default:
			return left, nil
		}
	}
}

func (p *parser) parseAddSub() (float64, error) {
	left, err := p.parseMulDiv()
	if err != nil {
		return 0, err
	}
	for {
		tok := p.peek()
		if tok.kind == tokPlus {
			p.next()
			right, err := p.parseMulDiv()
			if err != nil {
				return 0, err
			}
			if !p.validate {
				left += right
			}
		} else if tok.kind == tokMinus {
			p.next()
			right, err := p.parseMulDiv()
			if err != nil {
				return 0, err
			}
			if !p.validate {
				left -= right
			}
		} else {
			return left, nil
		}
	}
}

func (p *parser) parseMulDiv() (float64, error) {
	left, err := p.parsePower()
	if err != nil {
		return 0, err
	}
	for {
		tok := p.peek()
		switch tok.kind {
		case tokStar:
			p.next()
			right, err := p.parsePower()
			if err != nil {
				return 0, err
			}
			if !p.validate {
				left *= right
			}
		case tokSlash:
			p.next()
			right, err := p.parsePower()
			if err != nil {
				return 0, err
			}
			if !p.validate {
				if right == 0 {
					return 0, errors.New("nullával való osztás")
				}
				left /= right
			}
		case tokPercent:
			p.next()
			right, err := p.parsePower()
			if err != nil {
				return 0, err
			}
			if !p.validate {
				if right == 0 {
					return 0, errors.New("nullával való osztás")
				}
				left = math.Mod(left, right)
			}
		default:
			return left, nil
		}
	}
}

func (p *parser) parsePower() (float64, error) {
	base, err := p.parseUnary()
	if err != nil {
		return 0, err
	}
	if p.peek().kind == tokCaret {
		p.next()
		exp, err := p.parsePower()
		if err != nil {
			return 0, err
		}
		if !p.validate {
			res := math.Pow(base, exp)
			if math.IsNaN(res) || math.IsInf(res, 0) {
				return 0, errors.New("érvénytelen hatványozás")
			}
			return res, nil
		}
	}
	return base, nil
}

func (p *parser) parseUnary() (float64, error) {
	tok := p.peek()
	if tok.kind == tokPlus {
		p.next()
		return p.parseUnary()
	}
	if tok.kind == tokMinus {
		p.next()
		v, err := p.parseUnary()
		if err != nil {
			return 0, err
		}
		return -v, nil
	}
	return p.parsePrimary()
}

func (p *parser) parsePrimary() (float64, error) {
	tok := p.next()
	switch tok.kind {
	case tokNumber:
		return tok.num, nil
	case tokLParen:
		v, err := p.parseComparison()
		if err != nil {
			return 0, err
		}
		if p.next().kind != tokRParen {
			return 0, errors.New("hiányzó záró zárójel a képletben")
		}
		return v, nil
	case tokIdent:
		if p.peek().kind == tokLParen {
			return p.parseFuncCall(tok.text)
		}
		norm := NormalizeIdentifier(tok.text)
		if p.validate {
			if p.known != nil {
				if _, ok := p.known[norm]; !ok {
					return 0, fmt.Errorf("ismeretlen mező a képletben: „%s”", tok.text)
				}
			}
			return 0, nil
		}
		if val, ok := p.vars[norm]; ok {
			return val, nil
		}
		return 0, nil
	default:
		return 0, errors.New("hiányzó vagy érvénytelen kifejezés a képletben")
	}
}

func (p *parser) parseFuncCall(rawName string) (float64, error) {
	p.next() // consume '('
	fn := strings.ToUpper(NormalizeIdentifier(rawName))
	var args []float64
	if p.peek().kind != tokRParen {
		for {
			val, err := p.parseComparison()
			if err != nil {
				return 0, err
			}
			args = append(args, val)
			if p.peek().kind == tokComma {
				p.next()
				continue
			}
			break
		}
	}
	if p.next().kind != tokRParen {
		return 0, fmt.Errorf("hiányzó záró zárójel a(z) %s() függvény után", rawName)
	}

	if p.validate {
		switch fn {
		case "SUM", "AVG", "MIN", "MAX", "COALESCE":
			if len(args) < 1 {
				return 0, fmt.Errorf("a(z) %s() függvényhez legalább 1 argumentum kell", fn)
			}
		case "ROUND":
			if len(args) < 1 || len(args) > 2 {
				return 0, errors.New("a ROUND() függvény 1 vagy 2 argumentumot vár")
			}
		case "FLOOR", "CEIL", "ABS":
			if len(args) != 1 {
				return 0, fmt.Errorf("a(z) %s() függvény pontosan 1 argumentumot vár", fn)
			}
		case "IF":
			if len(args) != 3 {
				return 0, errors.New("az IF() függvény 3 argumentumot vár: IF(feltétel, igaz, hamis)")
			}
		default:
			return 0, fmt.Errorf("ismeretlen függvény: %s", rawName)
		}
		return 0, nil
	}

	switch fn {
	case "SUM":
		sum := 0.0
		for _, a := range args {
			sum += a
		}
		return sum, nil
	case "AVG":
		if len(args) == 0 {
			return 0, errors.New("az AVG() függvényhez legalább 1 érték kell")
		}
		sum := 0.0
		for _, a := range args {
			sum += a
		}
		return sum / float64(len(args)), nil
	case "MIN":
		if len(args) == 0 {
			return 0, errors.New("a MIN() függvényhez legalább 1 érték kell")
		}
		m := args[0]
		for _, a := range args[1:] {
			if a < m {
				m = a
			}
		}
		return m, nil
	case "MAX":
		if len(args) == 0 {
			return 0, errors.New("a MAX() függvényhez legalább 1 érték kell")
		}
		m := args[0]
		for _, a := range args[1:] {
			if a > m {
				m = a
			}
		}
		return m, nil
	case "ROUND":
		if len(args) < 1 || len(args) > 2 {
			return 0, errors.New("a ROUND() függvény 1 vagy 2 argumentumot vár")
		}
		digits := 0
		if len(args) == 2 {
			digits = int(math.Round(args[1]))
		}
		pow := math.Pow(10, float64(digits))
		return math.Round(args[0]*pow) / pow, nil
	case "FLOOR":
		if len(args) != 1 {
			return 0, errors.New("a FLOOR() függvény 1 argumentumot vár")
		}
		return math.Floor(args[0]), nil
	case "CEIL":
		if len(args) != 1 {
			return 0, errors.New("a CEIL() függvény 1 argumentumot vár")
		}
		return math.Ceil(args[0]), nil
	case "ABS":
		if len(args) != 1 {
			return 0, errors.New("az ABS() függvény 1 argumentumot vár")
		}
		return math.Abs(args[0]), nil
	case "IF":
		if len(args) != 3 {
			return 0, errors.New("az IF() függvény 3 argumentumot vár")
		}
		if args[0] != 0 {
			return args[1], nil
		}
		return args[2], nil
	case "COALESCE":
		for _, a := range args {
			if a != 0 {
				return a, nil
			}
		}
		return 0, nil
	default:
		return 0, fmt.Errorf("ismeretlen függvény: %s", rawName)
	}
}

// ExtractReferences returns normalized field identifier references found in expr (excluding function names).
func ExtractReferences(expr string) ([]string, error) {
	cleaned := strings.TrimSpace(expr)
	cleaned = strings.TrimPrefix(cleaned, "=")
	if strings.TrimSpace(cleaned) == "" {
		return nil, errors.New("a képlet nem lehet üres")
	}
	tokens, err := tokenize(cleaned)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{})
	var refs []string
	for i := 0; i < len(tokens)-1; i++ {
		if tokens[i].kind == tokIdent && tokens[i+1].kind != tokLParen {
			norm := NormalizeIdentifier(tokens[i].text)
			if norm != "" {
				if _, ok := seen[norm]; !ok {
					seen[norm] = struct{}{}
					refs = append(refs, norm)
				}
			}
		}
	}
	return refs, nil
}

// Validate checks syntax, supported functions, and optionally verifies field references exist in knownFields.
func Validate(expr string, knownFields []string) error {
	cleaned := strings.TrimSpace(expr)
	cleaned = strings.TrimPrefix(cleaned, "=")
	if strings.TrimSpace(cleaned) == "" {
		return errors.New("a képlet nem lehet üres")
	}
	tokens, err := tokenize(cleaned)
	if err != nil {
		return err
	}
	var known map[string]struct{}
	if knownFields != nil {
		known = make(map[string]struct{}, len(knownFields))
		for _, name := range knownFields {
			known[NormalizeIdentifier(name)] = struct{}{}
		}
	}
	p := &parser{tokens: tokens, validate: true, known: known}
	if _, err := p.parseComparison(); err != nil {
		return err
	}
	if p.peek().kind != tokEOF {
		return fmt.Errorf("váratlan elem a képlet végén: %q", p.peek().text)
	}
	return nil
}

// Evaluate parses and computes expr using normalized variable bindings.
func Evaluate(expr string, vars map[string]float64) (float64, error) {
	cleaned := strings.TrimSpace(expr)
	cleaned = strings.TrimPrefix(cleaned, "=")
	if strings.TrimSpace(cleaned) == "" {
		return 0, errors.New("a képlet nem lehet üres")
	}
	tokens, err := tokenize(cleaned)
	if err != nil {
		return 0, err
	}
	normVars := make(map[string]float64, len(vars))
	for k, v := range vars {
		normVars[NormalizeIdentifier(k)] = v
	}
	p := &parser{tokens: tokens, vars: normVars}
	val, err := p.parseComparison()
	if err != nil {
		return 0, err
	}
	if p.peek().kind != tokEOF {
		return 0, fmt.Errorf("váratlan elem a képlet végén: %q", p.peek().text)
	}
	if math.IsNaN(val) || math.IsInf(val, 0) {
		return 0, errors.New("a számítás eredménye nem véges szám")
	}
	return val, nil
}

// EvaluateExpressionString evaluates raw if it begins with '='.
func EvaluateExpressionString(raw string, vars map[string]float64) (float64, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "=") {
		return 0, false, nil
	}
	val, err := Evaluate(trimmed[1:], vars)
	if err != nil {
		return 0, true, err
	}
	return val, true, nil
}
