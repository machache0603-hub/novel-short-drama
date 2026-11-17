package mailsettings

import (
	"encoding/json"
	"os"
	"path/filepath"
)

type repository struct{ path string }

func (r repository) load() (settings, error) {
	var s settings
	b, err := os.ReadFile(r.path)
	if err != nil {
		return s, err
	}
	err = json.Unmarshal(b, &s)
	return s, err
}
func (r repository) save(s settings) error {
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(r.path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(r.path), ".smtp-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	// 写入授权码前先把临时文件限制为仅当前用户可访问（Windows 需显式设置 DACL）。
	if err = restrictToOwner(f.Name()); err != nil {
		f.Close()
		return err
	}
	if _, err = f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), r.path)
}
