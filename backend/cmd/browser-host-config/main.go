// Export only the non-secret supervisor configuration from the root .env.
package main

import (
	"backend/internal/config"
	"backend/internal/pkg/browserhost"
	"encoding/json"
	"flag"
	"log"
	"os"
	"path/filepath"
)

func main() {
	ext := flag.String("extension-dir", "extensions/doubao-browser", "extension source directory")
	flag.Parse()
	c := config.Load()
	if client, err := browserhost.New(c.BrowserHostSocket, c.BrowserHostOrigin); err != nil || client == nil {
		log.Fatal("browser host is not configured")
	}
	dir, err := filepath.Abs(c.BrowserHostData)
	if err != nil {
		log.Fatal(err)
	}
	e, err := filepath.Abs(*ext)
	if err != nil {
		log.Fatal(err)
	}
	err = json.NewEncoder(os.Stdout).Encode(map[string]any{"socket": c.BrowserHostSocket, "origin": c.BrowserHostOrigin, "dataDir": dir, "extensionDir": e})
	if err != nil {
		log.Fatal(err)
	}
}
