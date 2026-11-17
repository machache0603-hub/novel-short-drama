//go:build !windows

package mailsettings

// restrictToOwner 在 Unix 上无需额外处理：os.CreateTemp 以 0600 创建临时文件，Rename 后保持该权限。
func restrictToOwner(string) error { return nil }
