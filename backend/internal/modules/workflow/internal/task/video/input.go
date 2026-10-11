package video

// ResolveInput selects a video's local edit without changing its upstream output.
// An explicit empty edit stays empty; nil keeps following the connected input.
func ResolveInput(automatic string, override *string) string {
	if override != nil {
		return *override
	}
	return automatic
}
