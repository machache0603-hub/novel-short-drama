package imagetasks

import (
	"backend/internal/pkg/filedownload"
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"path"
)

func decodeImageResult(encoded string) ([]byte, error) {
	if int64(len(encoded)) > (filedownload.MaxBytes+2)/3*4 {
		return nil, &filedownload.Error{Code: "超过 64MB", Permanent: true}
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) == 0 || int64(len(data)) > filedownload.MaxBytes {
		return nil, &filedownload.Error{Code: "内联图片无效"}
	}
	return data, nil
}

func (g *Generator) readResult(ctx context.Context, id, rawURL, encoded string) ([]byte, error) {
	if encoded != "" {
		return decodeImageResult(encoded)
	}
	u, err := imageResultURL(g.base, id, rawURL)
	if err != nil {
		return nil, &filedownload.Error{Code: "地址不是当前服务商任务文件", Permanent: true}
	}
	ctx, cancel := context.WithTimeout(ctx, filedownload.Timeout)
	defer cancel()
	client := filedownload.Client(g.client)
	defer client.CloseIdleConnections()
	headers := http.Header{"Authorization": {"Bearer " + g.key}}
	get := func(target string) ([]byte, error) {
		url, e := imageResultURL(g.base, id, target)
		if e != nil {
			return nil, &filedownload.Error{Code: "刷新地址不是当前服务商任务文件", Permanent: true}
		}
		return filedownload.GetResumable(ctx, client, g.base+url.RequestURI(), headers, g.downloadWait)
	}
	data, firstErr := get(rawURL)
	if firstErr == nil {
		return data, nil
	}
	var failure *filedownload.Error
	if !errors.As(firstErr, &failure) || !(failure.Status == 401 || failure.Status == 403 || failure.Status == 404 || failure.Status == 410) || ctx.Err() != nil {
		return nil, firstErr
	}
	// An expired signed file URL is not a new generation. Query the original
	// task exactly once for a refreshed link and never emit billing observations.
	fresh, refreshErr := g.request(ctx, http.MethodGet, "/api/v1/image-tasks/"+id, nil, "")
	if refreshErr == nil {
		if fresh.ID != "" && fresh.ID != id {
			return nil, &filedownload.Error{Code: "刷新时返回了其他任务", Permanent: true}
		}
		if fresh.Status != "succeeded" {
			code := "原任务尚未返回可下载结果"
			if fresh.Status == "expired" {
				code = "上游原图已过保留期，请联系服务商恢复原任务"
			} else if fresh.Status == "succeeded_storage_failed" {
				code = "上游原图保存异常，请联系服务商恢复原任务"
			}
			return nil, &filedownload.Error{Code: code, Permanent: fresh.Status == "expired" || fresh.Status == "succeeded_storage_failed" || fresh.Status == "failed"}
		}
		if len(fresh.Result.Data) > 0 {
			item := fresh.Result.Data[0]
			if item.Base64 != "" {
				return decodeImageResult(item.Base64)
			}
			if item.URL != "" && item.URL != rawURL {
				// Reject unexpected origins/tasks instead of quietly using fallback.
				if _, err = imageResultURL(g.base, id, item.URL); err != nil {
					return nil, &filedownload.Error{Code: "刷新地址不是当前服务商任务文件", Permanent: true}
				}
				data, err = get(item.URL)
				if err == nil {
					return data, nil
				}
				if !errors.As(err, &failure) || !(failure.Status == 401 || failure.Status == 403 || failure.Status == 404 || failure.Status == 410) {
					return nil, err
				}
			}
		}
	}
	// This authenticated endpoint is documented independently of signed URLs.
	// The original validated basename preserves the original task's file index.
	fallback := g.base + "/api/v1/image-tasks/" + id + "/files/" + path.Base(u.Path)
	if fallback == rawURL {
		return nil, firstErr
	}
	return get(fallback)
}
