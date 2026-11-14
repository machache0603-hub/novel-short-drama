package doubaoweb

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestReferenceUploaderReusesConnectionAndHasTwelveHostSlots(t *testing.T) {
	u := NewUploader()
	transport := u.client.Transport.(*http.Transport)
	if transport.MaxConnsPerHost != 12 || transport.MaxIdleConnsPerHost != 12 {
		t.Fatal("原图直传连接上限不一致")
	}
	var requests atomic.Int32
	var connectionsMu sync.Mutex
	connections := map[string]bool{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		requests.Add(1)
		connectionsMu.Lock()
		connections[r.RemoteAddr] = true
		connectionsMu.Unlock()
		_, _ = io.WriteString(w, `{"code":2000}`+strings.Repeat(" ", 32<<10))
	}))
	defer server.Close()
	defer transport.CloseIdleConnections()
	// 只有本测试的 transport 将已通过白名单校验的请求交给隔离 HTTP 夹具。
	u.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		copy := r.Clone(r.Context())
		url := *r.URL
		url.Scheme, url.Host = "http", strings.TrimPrefix(server.URL, "http://")
		copy.URL = &url
		return server.Client().Transport.RoundTrip(copy)
	})
	for range 3 {
		if err := u.Upload(context.Background(), Ticket{"https://tos-hl-x.snssdk.com/upload/v1/service/object.png", "one-file-authorization"}, "image/png", []byte("fixture")); err != nil {
			t.Fatal(err)
		}
	}
	connectionsMu.Lock()
	defer connectionsMu.Unlock()
	if requests.Load() != 3 || len(connections) != 1 {
		t.Fatal("顺序直传没有复用原连接", requests.Load(), len(connections))
	}
}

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
