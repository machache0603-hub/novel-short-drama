package objectstore

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss"
	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss/credentials"
)

func testConfig() Config {
	return Config{Bucket: "test-assets", Region: "cn-hangzhou", Endpoint: "https://oss-cn-hangzhou-internal.aliyuncs.com", Prefix: "aivideo", AccessKeyID: "test-key", AccessKeySecret: "test-secret"}
}

func TestOSSRejectsPublicOrMismatchedDestinations(t *testing.T) {
	base := testConfig()
	if _, err := New(base); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*Config){
		func(c *Config) { c.Region = c.Endpoint },
		func(c *Config) { c.Bucket = c.Endpoint },
		func(c *Config) { c.Endpoint = "https://oss-cn-hangzhou.aliyuncs.com" },
		func(c *Config) { c.Endpoint = "http://oss-cn-hangzhou-internal.aliyuncs.com" },
		func(c *Config) { c.Endpoint = "https://oss-cn-beijing-internal.aliyuncs.com" },
		func(c *Config) { c.Endpoint = "https://oss-cn-hangzhou-internal.aliyuncs.com.evil.invalid" },
		func(c *Config) { c.Endpoint += "/path?credential=secret" },
		func(c *Config) { c.Prefix = "../foreign" },
		func(c *Config) { c.AccessKeySecret = "" },
	} {
		c := base
		change(&c)
		if _, err := New(c); err == nil {
			t.Fatal("invalid OSS configuration accepted")
		}
	}
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestOSSRequestsArePrivateSignedAndRangeBounded(t *testing.T) {
	c := testConfig()
	methods := []string{}
	httpClient := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		methods = append(methods, r.Method)
		if r.URL.Scheme != "https" || r.URL.Host != "test-assets.oss-cn-hangzhou-internal.aliyuncs.com" || r.URL.RawQuery != "" {
			t.Fatal("unexpected upload target")
		}
		if !strings.HasPrefix(r.Header.Get("Authorization"), "OSS4-HMAC-SHA256 ") {
			t.Fatal("missing V4 authentication")
		}
		h := http.Header{}
		body, status := "", 200
		switch r.Method {
		case "PUT":
			data, _ := io.ReadAll(r.Body)
			if string(data) != "hello" || r.Header.Get("Content-Md5") == "" || r.Header.Get("X-Oss-Object-Acl") != "private" {
				t.Fatal("upload missing integrity/privacy controls")
			}
			if r.Header.Get("X-Oss-Meta-Sha256") != fmt.Sprintf("%x", sha256.Sum256(data)) {
				t.Fatal("invalid stored identity")
			}
			crc := oss.NewCRC64(0)
			_, _ = crc.Write(data)
			h.Set("X-Oss-Hash-Crc64ecma", strconv.FormatUint(crc.Sum64(), 10))
		case "GET":
			if r.Header.Get("Range") != "bytes=1-3" {
				t.Fatal("range not forwarded")
			}
			status, body = 206, "ell"
			h.Set("Content-Range", "bytes 1-3/5")
		case "DELETE":
			status = 204
		}
		h.Set("Content-Length", strconv.Itoa(len(body)))
		return &http.Response{StatusCode: status, Header: h, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Request: r}, nil
	})}
	s := &client{config: c, sdk: oss.NewClient(oss.NewConfig().WithRegion(c.Region).WithEndpoint(c.Endpoint).
		WithCredentialsProvider(credentials.NewStaticCredentialsProvider(c.AccessKeyID, c.AccessKeySecret)).WithHttpClient(httpClient).WithRetryMaxAttempts(1))}
	ctx := context.Background()
	key := "aivideo/1/as_test/version"
	if err := s.Put(ctx, key, []byte("hello"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	body, err := s.OpenRange(ctx, key, 1, 3)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(body)
	body.Close()
	if err != nil || string(data) != "ell" {
		t.Fatal("bad range result", err)
	}
	if err := s.Delete(ctx, key); err != nil {
		t.Fatal(err)
	}
	if strings.Join(methods, ",") != "PUT,GET,DELETE" {
		t.Fatal(methods)
	}
	if err := s.Delete(ctx, "elsewhere/object"); err == nil {
		t.Fatal("prefix escape allowed")
	}
}

func TestOSSErrorsNeverExposeRequestCredentials(t *testing.T) {
	err := safeError(context.Background(), "upload", &oss.ServiceError{Code: "AccessDenied", Message: "secret-credential", RequestTarget: "https://private?token=secret-credential"})
	if err == nil || strings.Contains(err.Error(), "secret-credential") || !strings.Contains(err.Error(), "AccessDenied") {
		t.Fatal("unsafe error")
	}
	err = safeError(context.Background(), "read", &oss.ServiceError{Code: "secret-credential", Message: "secret-credential"})
	if err == nil || strings.Contains(err.Error(), "secret-credential") {
		t.Fatal("unsafe unknown code")
	}
}
