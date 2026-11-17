//go:build !windows

package mailsettings

import (
	"os"
	"path/filepath"
	"testing"
)

// assertOwnerOnly 在 Unix 上检查文件权限为 0600。
func assertOwnerOnly(t *testing.T, path string) {
	t.Helper()
	st, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0600 {
		t.Fatalf("文件权限 %o，期望 0600", st.Mode().Perm())
	}
}

// 存储目录不存在时由保存过程创建，目录权限为 0700，文件为 0600。
func TestUnixPrivateFileAndCreatedDirectory(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	repo := repository{path: filepath.Join(dir, "smtp-settings.json")}
	if err := repo.save(settings{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	assertOwnerOnly(t, repo.path)
	st, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm()&0077 != 0 {
		t.Fatalf("存储目录权限 %o 对组或其他用户开放", st.Mode().Perm())
	}
}
