// Package objectstore stores private, immutable asset bodies. Credentials and
// signed addresses never cross the application's HTTP boundary.
package objectstore

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss"
	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss/credentials"
)

type Config struct {
	Bucket          string
	Region          string
	Endpoint        string
	Prefix          string
	AccessKeyID     string `json:"-"`
	AccessKeySecret string `json:"-"`
	SessionToken    string `json:"-"`
}

// Store is deliberately smaller than the OSS API: no public ACL, signed URL,
// bucket enumeration, or user-supplied destination is supported.
type Store interface {
	Identity() string
	Prefix() string
	Put(context.Context, string, []byte, string) error
	OpenRange(context.Context, string, int64, int64) (io.ReadCloser, error)
	Delete(context.Context, string) error
}

var (
	bucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$`)
	regionPattern = regexp.MustCompile(`^[a-z][a-z0-9-]{1,48}[a-z0-9]$`)
	prefixPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*$`)
)

func (c Config) Validate() error {
	if !bucketPattern.MatchString(c.Bucket) {
		return errors.New("OSS_BUCKET 必须填写 Bucket 名称，不能填写网址")
	}
	if !regionPattern.MatchString(c.Region) || strings.HasPrefix(c.Region, "oss-") || strings.HasSuffix(c.Region, "-internal") {
		return errors.New("OSS_REGION 必须填写地域 ID，例如 cn-hangzhou，不能填写 Endpoint")
	}
	if c.Endpoint != "https://oss-"+c.Region+"-internal.aliyuncs.com" {
		return errors.New("OSS_ENDPOINT 必须是与 OSS_REGION 一致的 HTTPS 内网 Endpoint（不含 Bucket、路径或结尾斜杠）")
	}
	if !prefixPattern.MatchString(c.Prefix) || len(c.Prefix) > 120 {
		return errors.New("OSS_PREFIX 必须是非空的安全对象前缀，例如 aivideo")
	}
	if strings.TrimSpace(c.AccessKeyID) == "" || strings.TrimSpace(c.AccessKeySecret) == "" {
		return errors.New("OSS_ACCESS_KEY_ID 和 OSS_ACCESS_KEY_SECRET 必须同时配置")
	}
	return nil
}

type client struct {
	sdk    *oss.Client
	config Config
}

func New(c Config) (Store, error) {
	if err := c.Validate(); err != nil {
		return nil, err
	}
	transport := &http.Transport{
		Proxy:             nil, // An intranet endpoint must never be sent through a public proxy.
		DialContext:       (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ForceAttemptHTTP2: true, MaxIdleConns: 16, MaxIdleConnsPerHost: 8,
		IdleConnTimeout: 90 * time.Second, TLSHandshakeTimeout: 10 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
	}
	httpClient := &http.Client{Transport: transport, Timeout: 10 * time.Minute,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	// NewConfig, not LoadDefaultConfig: configuration and SDK logging cannot be
	// changed by ambient environment variables outside internal/config.
	cfg := oss.NewConfig().WithRegion(c.Region).WithEndpoint(c.Endpoint).
		WithCredentialsProvider(credentials.NewStaticCredentialsProvider(c.AccessKeyID, c.AccessKeySecret, c.SessionToken)).
		WithHttpClient(httpClient).WithRetryMaxAttempts(3)
	return &client{sdk: oss.NewClient(cfg), config: c}, nil
}

func (s *client) Identity() string {
	return s.config.Region + "/" + s.config.Bucket + "/" + s.config.Prefix
}
func (s *client) Prefix() string { return s.config.Prefix }

func (s *client) validKey(key string) bool {
	return strings.HasPrefix(key, s.config.Prefix+"/") &&
		len(key) <= 512 && !strings.ContainsAny(key, "\\?#\x00\r\n") &&
		!strings.Contains(key, "..") && !strings.Contains(key, "//")
}

// safeError deliberately discards raw SDK errors (which can contain signed
// requests and upstream response bodies). Only a known operation is returned.
func safeError(ctx context.Context, operation string, err error) error {
	if err == nil {
		return nil
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var serviceError *oss.ServiceError
	if errors.As(err, &serviceError) {
		switch serviceError.Code {
		case "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "NoSuchBucket", "NoSuchKey", "InvalidSecurityToken", "SecurityTokenExpired":
			return fmt.Errorf("OSS %s failed (%s)", operation, serviceError.Code)
		}
	}
	return fmt.Errorf("OSS %s failed; check intranet connectivity and object permissions", operation)
}

func (s *client) Put(ctx context.Context, key string, data []byte, mime string) error {
	if !s.validKey(key) {
		return errors.New("invalid OSS object key")
	}
	digest := md5.Sum(data) // OSS Content-MD5 is a transport checksum, not an identity.
	hash := sha256.Sum256(data)
	_, err := s.sdk.PutObject(ctx, &oss.PutObjectRequest{
		Bucket: oss.Ptr(s.config.Bucket), Key: oss.Ptr(key), Body: bytes.NewReader(data),
		ContentLength: oss.Ptr(int64(len(data))), ContentType: oss.Ptr(mime),
		ContentMD5: oss.Ptr(base64.StdEncoding.EncodeToString(digest[:])),
		Metadata:   map[string]string{"sha256": fmt.Sprintf("%x", hash)},
		// Explicitly private even if the Bucket was accidentally made public.
		Acl: oss.ObjectACLPrivate,
	})
	return safeError(ctx, "upload", err)
}

func (s *client) OpenRange(ctx context.Context, key string, offset, length int64) (io.ReadCloser, error) {
	if !s.validKey(key) || offset < 0 || length < 0 {
		return nil, errors.New("invalid OSS range")
	}
	if length == 0 {
		return io.NopCloser(bytes.NewReader(nil)), nil
	}
	rangeValue := fmt.Sprintf("bytes=%d-%d", offset, offset+length-1)
	out, err := s.sdk.GetObject(ctx, &oss.GetObjectRequest{
		Bucket: oss.Ptr(s.config.Bucket), Key: oss.Ptr(key), Range: oss.Ptr(rangeValue),
	})
	if err != nil {
		return nil, safeError(ctx, "read", err)
	}
	if out.ContentLength != length || out.StatusCode != http.StatusPartialContent ||
		!strings.HasPrefix(oss.ToString(out.ContentRange), fmt.Sprintf("bytes %d-%d/", offset, offset+length-1)) {
		out.Body.Close()
		return nil, errors.New("OSS returned an unexpected range")
	}
	return out.Body, nil
}

func (s *client) Delete(ctx context.Context, key string) error {
	if !s.validKey(key) {
		return errors.New("invalid OSS object key")
	}
	_, err := s.sdk.DeleteObject(ctx, &oss.DeleteObjectRequest{Bucket: oss.Ptr(s.config.Bucket), Key: oss.Ptr(key)})
	return safeError(ctx, "delete", err)
}
