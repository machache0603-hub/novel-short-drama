package pricing

import (
	"encoding/json"
	"math/big"
	"slices"
	"strings"
	"unicode/utf8"
)

// Only a finite tariff grammar is supported: positive decimal products, an
// optional seconds factor, tier labels, and resolution equality conditionals.
// This parser never executes upstream code, resolves names, or calls functions.
type tariffNode struct {
	kind                   string
	text                   string
	number                 *big.Rat
	left, right, otherwise *tariffNode
}

type tariffParser struct {
	text  string
	pos   int
	nodes int
}

func publicExpressionPrice(expression string, usage map[string]publicUsageUnit, multiplier *big.Rat) (Price, bool) {
	if len(expression) == 0 || len(expression) > 8192 {
		return Price{}, false
	}
	parser := tariffParser{text: expression}
	root, ok := parser.expression(0)
	if !ok || parser.skip() != len(expression) {
		return Price{}, false
	}
	var seconds, conditional bool
	if !validateTariff(root, usage, &seconds, &conditional) {
		return Price{}, false
	}
	if seconds && (usage["seconds"].Type != "number" || usage["seconds"].Unit != "second") {
		return Price{}, false
	}
	resolutions := []string{""}
	if conditional {
		resolutionUsage := usage["resolution"]
		resolutions = resolutionUsage.Enum
		if (resolutionUsage.Type != "" && resolutionUsage.Type != "string") || !validPublicResolutions(resolutions) {
			return Price{}, false
		}
	}
	price := Price{}
	for _, resolution := range resolutions {
		value, degree, valid := tariffCoefficient(root, resolution)
		if !valid {
			return Price{}, false
		}
		mode := "per_request"
		if degree == 1 {
			mode = "per_second"
		}
		if price.Mode != "" && price.Mode != mode {
			return Price{}, false
		}
		rate := publicMoney(value, multiplier)
		if rate == "" {
			return Price{}, false
		}
		price.Mode = mode
		if price.UnitPrice == "" {
			price.UnitPrice = rate
		}
		if conditional {
			if price.ResolutionPrices == nil {
				price.ResolutionPrices = make(map[string]string)
			}
			price.ResolutionPrices[resolution] = rate
		}
	}
	return price, price.Validate(price.Mode) == nil
}

func validPublicResolutions(values []string) bool {
	if len(values) == 0 || len(values) > 16 {
		return false
	}
	seen := make(map[string]bool)
	for _, value := range values {
		if value == "" || len(value) > 32 || strings.TrimSpace(value) != value || seen[value] {
			return false
		}
		seen[value] = true
	}
	return true
}

func (p *tariffParser) skip() int {
	for p.pos < len(p.text) && strings.ContainsRune(" \t\r\n", rune(p.text[p.pos])) {
		p.pos++
	}
	return p.pos
}

func (p *tariffParser) take(token string) bool {
	p.skip()
	if strings.HasPrefix(p.text[p.pos:], token) {
		p.pos += len(token)
		return true
	}
	return false
}

func (p *tariffParser) node(kind string) (*tariffNode, bool) {
	p.nodes++
	return &tariffNode{kind: kind}, p.nodes <= 128
}

func (p *tariffParser) expression(depth int) (*tariffNode, bool) {
	if depth > 16 {
		return nil, false
	}
	left, ok := p.product(depth + 1)
	if !ok || !p.take("==") {
		return left, ok
	}
	if left.kind != "resolution" {
		return nil, false
	}
	value, ok := p.string()
	if !ok || !p.take("?") {
		return nil, false
	}
	yes, ok := p.expression(depth + 1)
	if !ok || !p.take(":") {
		return nil, false
	}
	no, ok := p.expression(depth + 1)
	if !ok {
		return nil, false
	}
	n, ok := p.node("conditional")
	n.text, n.left, n.otherwise = value, yes, no
	return n, ok
}

func (p *tariffParser) product(depth int) (*tariffNode, bool) {
	left, ok := p.atom(depth)
	for ok && p.take("*") {
		right, valid := p.atom(depth)
		if !valid {
			return nil, false
		}
		n, valid := p.node("product")
		n.left, n.right = left, right
		left, ok = n, valid
	}
	return left, ok
}

func (p *tariffParser) atom(depth int) (*tariffNode, bool) {
	if depth > 16 {
		return nil, false
	}
	if p.take("(") {
		n, ok := p.expression(depth + 1)
		return n, ok && p.take(")")
	}
	if p.take("tier") {
		if !p.take("(") {
			return nil, false
		}
		label, ok := p.string()
		if !ok || label == "" || utf8.RuneCountInString(label) > 64 || !p.take(",") {
			return nil, false
		}
		n, ok := p.expression(depth + 1)
		return n, ok && p.take(")")
	}
	if p.take("u") {
		if !p.take("(") {
			return nil, false
		}
		field, ok := p.string()
		if !ok || (field != "seconds" && field != "resolution") || !p.take(")") {
			return nil, false
		}
		return p.node(field)
	}
	start := p.skip()
	for p.pos < len(p.text) && strings.ContainsRune("0123456789.eE+-", rune(p.text[p.pos])) {
		p.pos++
	}
	value, ok := publicDecimal(json.Number(p.text[start:p.pos]))
	if !ok {
		return nil, false
	}
	n, ok := p.node("number")
	n.number = value
	return n, ok
}

func (p *tariffParser) string() (string, bool) {
	start := p.skip()
	if !p.take(`"`) {
		return "", false
	}
	for p.pos < len(p.text) {
		c := p.text[p.pos]
		p.pos++
		if c == '\\' {
			if p.pos == len(p.text) {
				return "", false
			}
			p.pos++
		} else if c == '"' {
			var value string
			err := json.Unmarshal([]byte(p.text[start:p.pos]), &value)
			return value, err == nil && len(value) <= 256
		}
	}
	return "", false
}

func validateTariff(n *tariffNode, usage map[string]publicUsageUnit, seconds, conditional *bool) bool {
	switch n.kind {
	case "number":
		return true
	case "seconds":
		*seconds = true
		return true
	case "product":
		return validateTariff(n.left, usage, seconds, conditional) && validateTariff(n.right, usage, seconds, conditional)
	case "conditional":
		*conditional = true
		return slices.Contains(usage["resolution"].Enum, n.text) &&
			validateTariff(n.left, usage, seconds, conditional) && validateTariff(n.otherwise, usage, seconds, conditional)
	default:
		return false
	}
}

// Return a symbolic coefficient and seconds exponent, never a sample duration.
// Thus a fixed fee cannot accidentally be advertised as a per-second fee.
func tariffCoefficient(n *tariffNode, resolution string) (*big.Rat, int, bool) {
	switch n.kind {
	case "number":
		return new(big.Rat).Set(n.number), 0, true
	case "seconds":
		return big.NewRat(1, 1), 1, true
	case "conditional":
		if n.text == resolution {
			return tariffCoefficient(n.left, resolution)
		}
		return tariffCoefficient(n.otherwise, resolution)
	case "product":
		a, ad, ok := tariffCoefficient(n.left, resolution)
		if !ok {
			return nil, 0, false
		}
		b, bd, ok := tariffCoefficient(n.right, resolution)
		if !ok || ad+bd > 1 {
			return nil, 0, false
		}
		return a.Mul(a, b), ad + bd, true
	default:
		return nil, 0, false
	}
}
