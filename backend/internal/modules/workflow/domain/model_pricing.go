package domain

import (
	"bytes"
	"encoding/json"
)

// referencePrice 缺省保留，显式 null 删除；清除标记不由请求中的同名字段控制。
func (r *UserModelReq) UnmarshalJSON(raw []byte) error {
	type plain UserModelReq
	var value plain
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return err
	}
	*r = UserModelReq(value)
	if v, ok := fields["referencePrice"]; ok && bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
		r.ClearReferencePrice = true
	}
	return nil
}
