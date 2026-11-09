package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/publicerr"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestNoImageNoticeRequiresExplicitUpstreamFailure(t *testing.T) {
	for _, status := range []string{"failed", "succeeded"} {
		t.Run(status, func(t *testing.T) {
			g, err := New("https://images.example.com", "private-key")
			if err != nil {
				t.Fatal(err)
			}
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				body := `{"task_id":"imgtask_fixture","status":"` + status + `","error":{"code":"invalid_upstream_response","message":"upstream returned no usable image data"},"result":{"data":[]}}`
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
			_, err = g.Generate(context.Background(), RequestDTO{Model: "gpt-image-2.5-sunburst", Prompt: "test"})
			if err == nil || calls != 1 {
				t.Fatal("must preserve a single submission", calls, err)
			}
			var terminal *contract.ImageTaskTerminalError
			var pending *contract.ImageTaskPendingError
			if status == "failed" {
				if !errors.As(err, &terminal) || publicerr.ImageCode(err.Error(), 0) != "result_no_image" {
					t.Fatal("explicit failure was not classified", err)
				}
			} else if !errors.As(err, &pending) || publicerr.ImagePendingCode(err.Error(), "generating", true) != "result_missing" {
				t.Fatal("empty success must retain original pending task", err)
			}
		})
	}
}
