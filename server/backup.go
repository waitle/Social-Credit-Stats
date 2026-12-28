package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

// backupStore: 종단간 암호화된 백업 덩어리를 파일로 보관한다.
//   - id    : 클라이언트가 비밀번호에서 파생한 64자리 hex (서버는 비밀번호를 모른다)
//   - token : 쓰기 권한 증명 (64자리 hex). 서버는 sha256(token) 만 저장한다.
//   - 본문  : "AESB1" + IV + AES-GCM 암호문. 서버는 형식만 확인하고 내용은 볼 수 없다.
type backupStore struct {
	dir string
	max int64
	mu  sync.Mutex // 토큰 확인과 파일 변경을 한 묶음으로 처리한다
}

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

func tokenHash(token string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(token))) }

func (s *backupStore) paths(id string) (blob, tok string) {
	base := filepath.Join(s.dir, id[:2], id)
	return base + ".bin", base + ".tok"
}

// writeKeys: 쓰기 요청의 id 와 토큰. 형식이 틀리면 응답까지 보내고 ok=false.
func writeKeys(w http.ResponseWriter, r *http.Request) (id, token string, ok bool) {
	id, token = r.PathValue("id"), r.Header.Get("X-Write-Token")
	ok = hex64.MatchString(id) && hex64.MatchString(token)
	if !ok {
		httpError(w, http.StatusBadRequest, "bad id or token")
	}
	return id, token, ok
}

// checkToken: 기존 백업이 있으면 토큰이 맞아야 한다. 없으면 이번 토큰으로 새로 만든다.
func checkToken(tokPath, token string) (exists, ok bool) {
	b, err := os.ReadFile(tokPath)
	if errors.Is(err, os.ErrNotExist) {
		return false, true
	}
	return true, err == nil && constEq(strings.TrimSpace(string(b)), tokenHash(token))
}

func (s *backupStore) handlePut(w http.ResponseWriter, r *http.Request) {
	id, token, ok := writeKeys(w, r)
	if !ok {
		return
	}
	if r.ContentLength > s.max {
		httpError(w, http.StatusRequestEntityTooLarge, "too large")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, s.max+1))
	if err != nil {
		httpError(w, http.StatusBadRequest, "read failed")
		return
	}
	if int64(len(body)) > s.max {
		httpError(w, http.StatusRequestEntityTooLarge, "too large")
		return
	}
	if len(body) < 18 || string(body[:5]) != "AESB1" {
		httpError(w, http.StatusBadRequest, "not an encrypted backup")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	blob, tok := s.paths(id)
	exists, ok := checkToken(tok, token)
	if !ok {
		httpError(w, http.StatusForbidden, "token mismatch")
		return
	}
	// 토큰은 본문보다 먼저 쓰고 나중에 지운다. 중간에 실패해도 토큰 없는 본문이 남아 남이 새 토큰을 정하는 일이 없다
	err = os.MkdirAll(filepath.Dir(blob), 0o750)
	if err == nil && !exists {
		err = writeFileAtomic(tok, []byte(tokenHash(token)))
	}
	if err == nil {
		err = writeFileAtomic(blob, body)
	}
	if err != nil {
		httpError(w, http.StatusInternalServerError, "storage error")
		return
	}
	w.Header().Set("ETag", fmt.Sprintf(`"%x"`, sha256.Sum256(body)))
	if exists {
		w.WriteHeader(http.StatusNoContent)
	} else {
		w.WriteHeader(http.StatusCreated)
	}
}

func (s *backupStore) handleGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !hex64.MatchString(id) {
		httpError(w, http.StatusBadRequest, "bad id")
		return
	}
	blob, _ := s.paths(id)
	f, err := os.Open(blob)
	if err != nil {
		httpError(w, http.StatusNotFound, "not found")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		httpError(w, http.StatusInternalServerError, "storage error")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store")
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func (s *backupStore) handleDelete(w http.ResponseWriter, r *http.Request) {
	id, token, ok := writeKeys(w, r)
	if !ok {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	blob, tok := s.paths(id)
	exists, ok := checkToken(tok, token)
	if !exists {
		httpError(w, http.StatusNotFound, "not found")
		return
	}
	if !ok {
		httpError(w, http.StatusForbidden, "token mismatch")
		return
	}
	if err := os.Remove(blob); err != nil && !errors.Is(err, os.ErrNotExist) {
		httpError(w, http.StatusInternalServerError, "storage error")
		return
	}
	_ = os.Remove(tok)
	w.WriteHeader(http.StatusNoContent)
}
