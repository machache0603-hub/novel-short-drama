package doubaoweb

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestReferenceUploadRestrictsTargetAndHeaders(t *testing.T) {
	ticket := Ticket{URL: "https://tos-hl-x.snssdk.com/upload/v1/service/object.png", Authorization: "one-file-authorization"}
	if err := Validate(ticket); err != nil {
		t.Fatal(err)
	}
	regional := ticket
	regional.URL = "https://tos-d-x-lf.snssdk.com/upload/v1/service/object.png"
	if err := Validate(regional); err != nil {
		t.Fatal("网页分配的另一上传主机被错误拒绝", err)
	}
	for _, raw := range []string{"http://tos-hl-x.snssdk.com/upload/v1/service/a", "https://127.0.0.1/upload/v1/service/a", "https://tos-hl-x.snssdk.com.evil.example/upload/v1/service/a", "https://tos-hl-x.snssdk.com:444/upload/v1/service/a", "https://tos-hl-x.snssdk.com/upload/v1/service/../a", "https://tos-hl-x.snssdk.com/upload/v1/service/%2e%2e/a", "https://tos-hl-x.snssdk.com/other/service/a", ticket.URL + "?token=secret"} {
		bad := ticket
		bad.URL = raw
		if Validate(bad) == nil {
			t.Errorf("accepted invalid target %q", raw)
		}
	}
	for _, raw := range []string{"https://tos-d-x-lf.snssdk.com.evil.example/upload/v1/service/a", "https://unverified.snssdk.com/upload/v1/service/a", "https://tos-d-x-lf.snssdk.com:443/upload/v1/service/a", "https://tos-d-x-lf.snssdk.com/upload/v1/service/%2e%2e/a", "https://user@tos-d-x-lf.snssdk.com/upload/v1/service/a", regional.URL + "#fragment"} {
		bad := regional
		bad.URL = raw
		if Validate(bad) == nil {
			t.Errorf("accepted invalid regional target %q", raw)
		}
	}
	bad := ticket
	bad.Authorization = "header\r\nCookie: secret"
	if Validate(bad) == nil {
		t.Fatal("header injection")
	}
	calls := 0
	u := &Uploader{client: &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		b, _ := io.ReadAll(r.Body)
		if string(b) != "123456789" || r.Header.Get("Content-CRC32") != "cbf43926" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != ticket.Authorization {
			t.Fatal("unexpected upload")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":2000}`)), Header: make(http.Header)}, nil
	})}}
	if err := u.Upload(context.Background(), ticket, "image/png", []byte("123456789")); err != nil || calls != 1 {
		t.Fatal(err, calls)
	}
	if err := u.Upload(context.Background(), regional, "image/png", []byte("123456789")); err != nil || calls != 2 {
		t.Fatal(err, calls)
	}
}

func TestReferenceUploadRejectsUnconfirmedResponse(t *testing.T) {
	for _, body := range []string{`{}`, `{"code":5000,"message":"secret.example/token"}`, `<html>error</html>`} {
		u := &Uploader{client: &http.Client{Transport: transportFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
		})}}
		err := u.Upload(context.Background(), Ticket{"https://tos-hl-x.snssdk.com/upload/v1/service/object.png", "one-file-authorization"}, "image/png", []byte("data"))
		if err != ErrUpload {
			t.Fatal("raw response leaked or false success", err)
		}
	}
}

func TestReferenceUploadRegionalRoutes(t *testing.T) {
	for _, host := range []string{"tos-hl-x.snssdk.com", "tos-lf-x.snssdk.com", "tos-d-x-lf.snssdk.com", "tos-lq-x.bytedancevod.com", "tos-d-cm-hl.snssdk.com", "tos-d-ct-lf.snssdk.com", "tos-d-cu-lq.bytedancevod.com", "tos-nc2-slb1.bytecdn.cn", "tos-nc2-slb2.bytecdn.cn", "tos-lf-x-tob.bytecdn.cn", "tos-lq-x-tob.bytecdn.cn", "tos-hl-x-tob.bytecdn.cn"} {
		t.Run(host, func(t *testing.T) {
			good := Ticket{URL: "https://" + host + "/upload/v1/service/reference.png", Authorization: "one-file-authorization"}
			if err := Validate(good); err != nil {
				t.Fatal(err)
			}
			for _, badHost := range []string{host + ".evil.example", "unknown." + host, host + ":443", "user@" + host} {
				bad := good
				bad.URL = "https://" + badHost + "/upload/v1/service/reference.png"
				if Validate(bad) == nil {
					t.Fatalf("accepted invalid host %q", badHost)
				}
			}
		})
	}
	for _, host := range []string{"tos-unknown.snssdk.com", "tos-d-unknown-hl.snssdk.com", "tos-d-cm-unknown.snssdk.com", "unverified.bytedancevod.com"} {
		if Validate(Ticket{URL: "https://" + host + "/upload/v1/service/reference.png", Authorization: "one-file-authorization"}) == nil {
			t.Fatalf("accepted unapproved route %q", host)
		}
	}
}
