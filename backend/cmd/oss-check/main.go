// oss-check verifies the configured intranet path without reading user assets.
// Run from backend/ on the ECS instance in the Bucket's region.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"os"
	"time"

	"backend/internal/config"
	"backend/internal/pkg/objectstore"
)

func check() error {
	cfg := config.Load()
	store, err := objectstore.New(cfg.OSS)
	if err != nil {
		return err
	}
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return err
	}
	key := store.Prefix() + "/_checks/" + hex.EncodeToString(token[:])
	data := []byte("mojian OSS intranet storage probe: " + hex.EncodeToString(token[:]))
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	// An ambiguous upload may still have created the probe. Always try to remove
	// this exact key, including when the round-trip check fails.
	defer func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), 20*time.Second)
		defer stop()
		_ = store.Delete(cleanupCtx, key)
	}()
	if err := store.Put(ctx, key, data, "text/plain"); err != nil {
		return err
	}
	for _, part := range [][2]int64{{0, int64(len(data))}, {4, 7}} {
		body, err := store.OpenRange(ctx, key, part[0], part[1])
		if err != nil {
			return err
		}
		got, readErr := io.ReadAll(io.LimitReader(body, part[1]+1))
		body.Close()
		if readErr != nil {
			return readErr
		}
		if !bytes.Equal(got, data[part[0]:part[0]+part[1]]) {
			return fmt.Errorf("OSS round-trip checksum/range mismatch")
		}
	}
	if err := store.Delete(ctx, key); err != nil {
		return err
	}
	fmt.Println(`{"ok":true,"endpointType":"internal","upload":true,"read":true,"range":true,"delete":true}`)
	return nil
}

func main() {
	validateOnly := flag.Bool("validate-only", false, "validate local configuration without contacting OSS")
	flag.Parse()
	if *validateOnly {
		if err := config.Load().OSS.Validate(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(`{"ok":true,"configuration":"valid","networkChecked":false}`)
		return
	}
	if err := check(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
