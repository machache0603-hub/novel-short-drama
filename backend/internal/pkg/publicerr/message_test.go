package publicerr

import (
	"encoding/json"
	"os"
	"testing"
)

func TestGenerationMessages(t *testing.T) {
	data, err := os.ReadFile("testdata/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ Raw, Want string }
	if err = json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		if got := Generation(tc.Raw); got != tc.Want {
			t.Errorf("%q: got %q, want %q", tc.Raw, got, tc.Want)
		}
		if Generation(tc.Want) != tc.Want {
			t.Errorf("not idempotent: %q", tc.Want)
		}
	}
}

func TestAPIBusinessErrors(t *testing.T) {
	for _, code := range []int{60016, 60019, 60020, 60024, 60027} {
		if API(code, "provider/private-url/secret") == "provider/private-url/secret" {
			t.Fatal("configuration detail leaked", code)
		}
	}
	for _, code := range []int{10001, 20001, 60002, 140002} {
		if API(code, "本站本地校验") != "本站本地校验" {
			t.Fatal("local business error lost", code)
		}
	}
}
