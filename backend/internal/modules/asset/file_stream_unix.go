//go:build !windows

package asset

import "os"

func openAssetStream(path string) (*os.File, error) { return os.Open(path) }

func replaceAssetFile(from, to string) error { return os.Rename(from, to) }
