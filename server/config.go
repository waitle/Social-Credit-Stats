package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

// configStore: 원격 설정 JSON 을 메모리에 들고, gzip 본문과 ETag 를 미리 계산해 둔다.
// 요청마다 할당/압축이 없어서 매우 가볍다. 파일이 바뀌면 주기적으로 다시 읽는다.
type configStore struct {
	path string
	cur  atomic.Pointer[loadedConfig]
}

type loadedConfig struct {
	raw, gz []byte
	etag    string
	mod     time.Time
}

const defaultConfig = `{"latestVersion":"","flags":{},"parser":{"etaLabels":[],"protectLabels":[]}}`

func (c *configStore) load() error {
	data, err := os.ReadFile(c.path)
	var mod time.Time
	if os.IsNotExist(err) {
		data = []byte(defaultConfig) // 설정 파일이 없으면 빈 설정으로 시작
	} else if err != nil {
		return err
	} else if st, err := os.Stat(c.path); err == nil {
		mod = st.ModTime()
	}
	var object map[string]any
	if err := json.Unmarshal(data, &object); err != nil {
		return fmt.Errorf("config %s: %w", c.path, err)
	}
	var raw, gz bytes.Buffer
	_ = json.Compact(&raw, data) // 위에서 올바른 JSON 임을 확인했다
	zw, _ := gzip.NewWriterLevel(&gz, gzip.BestCompression)
	_, _ = zw.Write(raw.Bytes())
	_ = zw.Close()
	sum := sha256.Sum256(raw.Bytes())
	c.cur.Store(&loadedConfig{raw.Bytes(), gz.Bytes(), fmt.Sprintf(`"%x"`, sum[:8]), mod})
	return nil
}

// reloadIfChanged: 파일 수정 시각이 바뀌면 다시 읽는다 (fsnotify 같은 외부 의존성 없이).
func (c *configStore) reloadIfChanged() {
	st, err := os.Stat(c.path)
	if err != nil || st.ModTime().Equal(c.cur.Load().mod) {
		return
	}
	if err := c.load(); err != nil {
		log.Printf("config reload failed (keeping previous): %v", err)
	} else {
		log.Print("config reloaded")
	}
}

func (c *configStore) serve(w http.ResponseWriter, r *http.Request) {
	cur, h := c.cur.Load(), w.Header()
	h.Set("ETag", cur.etag)
	h.Set("Cache-Control", "public, max-age=300")
	h.Set("Vary", "Accept-Encoding")
	if strings.Contains(r.Header.Get("If-None-Match"), cur.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	body := cur.raw
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		body = cur.gz
	}
	_, _ = w.Write(body)
}
