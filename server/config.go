package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// configStore: 원격 설정 JSON 과 미리 계산한 gzip 본문·ETag (요청마다 할당/압축 없음).
type configStore struct {
	path    string
	mu      sync.RWMutex
	raw, gz []byte
	etag    string
	mod     time.Time // load 와 reloadIfChanged 는 같은 고루틴에서만 부르므로 잠금 없이 읽는다
}

const defaultConfig = `{"latestVersion":"","flags":{},"parser":{"etaLabels":[],"protectLabels":[]}}`

// load: 설정 파일을 읽어 압축·ETag 를 다시 계산한다. 파일이 없으면 빈 설정, 잘못된 JSON 이면 이전 설정 유지.
func (c *configStore) load() error {
	data, mod := []byte(defaultConfig), time.Time{}
	if st, err := os.Stat(c.path); err == nil {
		if data, err = os.ReadFile(c.path); err != nil {
			return err
		}
		mod = st.ModTime()
	} else if !os.IsNotExist(err) {
		return err
	}
	var raw, gzb bytes.Buffer
	if err := json.Compact(&raw, data); err != nil {
		return fmt.Errorf("config %s: %w", c.path, err)
	}
	zw, _ := gzip.NewWriterLevel(&gzb, gzip.BestCompression)
	_, _ = zw.Write(raw.Bytes())
	_ = zw.Close()
	sum := sha256.Sum256(raw.Bytes())
	c.mu.Lock()
	c.raw, c.gz, c.etag, c.mod = raw.Bytes(), gzb.Bytes(), `"`+hex.EncodeToString(sum[:8])+`"`, mod
	c.mu.Unlock()
	return nil
}

// reloadIfChanged: 파일 수정 시각이 바뀌었을 때만 다시 읽는다.
func (c *configStore) reloadIfChanged() {
	if st, err := os.Stat(c.path); err != nil || st.ModTime().Equal(c.mod) {
		return
	} else if err := c.load(); err != nil {
		log.Printf("config reload failed (keeping previous): %v", err)
	} else {
		log.Print("config reloaded")
	}
}

func (c *configStore) serve(w http.ResponseWriter, r *http.Request) {
	c.mu.RLock()
	raw, gz, etag := c.raw, c.gz, c.etag
	c.mu.RUnlock()
	h := w.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "public, max-age=300")
	h.Set("Vary", "Accept-Encoding")
	if strings.Contains(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		raw = gz
	}
	_, _ = w.Write(raw)
}
