package rating

// CloneVersion 在受理、发布和上下文传递的边界复制可变容器，避免原配置改动污染冻结价目。
func CloneVersion(v Version) Version {
	if v.Items != nil {
		items := make([]Item, len(v.Items))
		for i, item := range v.Items {
			items[i] = item
			if item.Conditions != nil {
				items[i].Conditions = make([]Condition, len(item.Conditions))
				for j, condition := range item.Conditions {
					items[i].Conditions[j] = condition
					items[i].Conditions[j].Values = append([]string(nil), condition.Values...)
				}
			}
		}
		v.Items = items
	}
	if v.Domains != nil {
		domains := make(map[string][]string, len(v.Domains))
		for key, values := range v.Domains {
			domains[key] = append([]string(nil), values...)
		}
		v.Domains = domains
	}
	return v
}

// CloneQuote 使报价与调用方持有的规格、用量预估及价目容器相互独立。
func CloneQuote(q Quote) Quote {
	q.Version = CloneVersion(q.Version)
	if q.LegacyAuthorizationCeiling != nil {
		ceiling := *q.LegacyAuthorizationCeiling
		q.LegacyAuthorizationCeiling = &ceiling
	}
	if q.AuthorizationCeilingMicros != nil {
		ceiling := *q.AuthorizationCeilingMicros
		q.AuthorizationCeilingMicros = &ceiling
	}
	if q.Specification != nil {
		spec := make(Specification, len(q.Specification))
		for key, value := range q.Specification {
			spec[key] = value
		}
		q.Specification = spec
	}
	if q.Expected != nil {
		expected := make(map[string]int64, len(q.Expected))
		for key, value := range q.Expected {
			expected[key] = value
		}
		q.Expected = expected
	}
	return q
}
