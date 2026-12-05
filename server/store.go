package main

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
	"time"
)

// reportStore: 익명 상태 보고를 "날짜 → 키 → 횟수" 카운터로만 보관한다. 원본 요청은 저장하지 않는다.
type reportStore struct {
	dir   string
	mu    sync.Mutex
	day   string
	count map[string]uint64
	dirty bool
}

var safeCode = regexp.MustCompile(`[^a-zA-Z0-9:._#()\-가-힣 ]`)

func clean(s string, max int) string {
	s = safeCode.ReplaceAllString(s, "")
	return s[:min(len(s), max)]
}

func today() string { return time.Now().UTC().Format("2006-01-02") }

func (s *reportStore) file(day string) string { return filepath.Join(s.dir, filepath.Base(day)+".json") }

func (s *reportStore) read(day string) map[string]uint64 {
	m := map[string]uint64{}
	if b, err := os.ReadFile(s.file(day)); err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

func (s *reportStore) handleReport(w http.ResponseWriter, r *http.Request) {
	var body struct { // JSON 키는 대소문자 구분 없이 v, items, kind, list, detail, etaFound, etaTotal
		V     string
		Items []struct {
			V, Kind, List, Detail string
			EtaFound, EtaTotal    *int
		}
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&body); err != nil {
		httpError(w, http.StatusBadRequest, "bad json")
		return
	}
	keys := make([]string, 0, 100)
	for _, it := range body.Items[:min(len(body.Items), 50)] {
		v := "v=" + clean(cmp.Or(it.V, body.V), 16)
		switch it.Kind {
		case "list":
			keys = append(keys, v+"|list="+clean(it.List, 60))
		case "detail":
			keys = append(keys, v+"|detail="+clean(it.Detail, 60))
			if it.EtaTotal != nil && *it.EtaTotal > 0 && it.EtaFound != nil {
				ratio := "some"
				if *it.EtaFound == 0 {
					ratio = "none"
				} else if *it.EtaFound >= *it.EtaTotal {
					ratio = "all"
				}
				keys = append(keys, v+"|eta="+ratio)
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, k := range keys {
		if len(s.count) < 5000 || s.count[k] > 0 { // 키 폭주 방지
			s.count[k]++
			s.dirty = true
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *reportStore) handleStats(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	cur, counts := s.day, maps.Clone(s.count)
	s.mu.Unlock()
	if day := cmp.Or(r.URL.Query().Get("day"), cur); day != cur {
		cur, counts = day, s.read(day)
	}
	type kv struct {
		Key   string `json:"key"`
		Count uint64 `json:"count"`
	}
	out := make([]kv, 0, len(counts))
	for k, v := range counts {
		out = append(out, kv{k, v})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Count > out[j].Count })
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"day": cur, "items": out})
}

// flush: 바뀐 카운터를 그날 파일에 쓰고, 날짜가 바뀌었으면 새 카운터로 넘어간다 (주기적으로·종료 시 호출).
func (s *reportStore) flush() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dirty {
		b, _ := json.Marshal(s.count)
		if err := writeFileAtomic(s.file(s.day), b); err != nil {
			log.Printf("report flush: %v", err)
			return
		}
		s.dirty = false
	}
	if d := today(); d != s.day {
		s.day, s.count = d, map[string]uint64{}
	}
}

// backupStore: 종단간 암호화 백업("AESB1"+IV+AES-GCM)을 형식만 확인해 보관한다.
// id·쓰기 토큰은 클라이언트가 비밀번호에서 파생한 64자리 hex 이고, 서버는 sha256(token) 만 저장한다.
type backupStore struct {
	dir string
	max int64
	mu  sync.Mutex // 쓰기/삭제 직렬화
}

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// target: id(쓰기면 X-Write-Token 도) 형식을 확인하고 확장자 없는 파일 경로를 준다. 틀리면 400 을 쓰고 ok=false.
func (s *backupStore) target(w http.ResponseWriter, r *http.Request, write bool) (string, bool) {
	if id := r.PathValue("id"); hex64.MatchString(id) && (!write || hex64.MatchString(r.Header.Get("X-Write-Token"))) {
		return filepath.Join(s.dir, id[:2], id), true
	}
	httpError(w, http.StatusBadRequest, "bad id or token")
	return "", false
}

func (s *backupStore) handleGet(w http.ResponseWriter, r *http.Request) {
	if p, ok := s.target(w, r, false); ok {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, p+".bin")
	}
}

// handleWrite: PUT(생성·덮어쓰기)과 DELETE. 백업이 이미 있으면 토큰 해시가 저장된 값과 같아야 한다.
func (s *backupStore) handleWrite(w http.ResponseWriter, r *http.Request) {
	p, ok := s.target(w, r, true)
	if !ok {
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, s.max+1))
	sum := sha256.Sum256([]byte(r.Header.Get("X-Write-Token")))
	hash, del := hex.EncodeToString(sum[:]), r.Method == http.MethodDelete
	s.mu.Lock()
	defer s.mu.Unlock()
	old, rerr := os.ReadFile(p + ".tok")
	exists := !errors.Is(rerr, os.ErrNotExist)
	switch {
	case err != nil:
		httpError(w, http.StatusBadRequest, "read failed")
	case del && !exists:
		httpError(w, http.StatusNotFound, "not found")
	case exists && (rerr != nil || !constEq(string(bytes.TrimSpace(old)), hash)):
		httpError(w, http.StatusForbidden, "token mismatch")
	case del:
		_ = os.Remove(p + ".bin")
		_ = os.Remove(p + ".tok")
		w.WriteHeader(http.StatusNoContent)
	case int64(len(body)) > s.max:
		httpError(w, http.StatusRequestEntityTooLarge, "too large")
	case len(body) < 18 || !bytes.HasPrefix(body, []byte("AESB1")):
		httpError(w, http.StatusBadRequest, "not an encrypted backup")
	default:
		err = writeFileAtomic(p+".bin", body)
		if err == nil && !exists {
			err = writeFileAtomic(p+".tok", []byte(hash))
		}
		if err != nil {
			httpError(w, http.StatusInternalServerError, "storage error")
		} else if exists {
			w.WriteHeader(http.StatusNoContent)
		} else {
			w.WriteHeader(http.StatusCreated)
		}
	}
}
