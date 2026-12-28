package main

import (
	"cmp"
	"encoding/json"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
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

type reportItem struct {
	V        string `json:"v"`
	Kind     string `json:"kind"`
	List     string `json:"list"`
	Detail   string `json:"detail"`
	EtaFound *int   `json:"etaFound"`
	EtaTotal *int   `json:"etaTotal"`
}

type reportBody struct {
	V     string       `json:"v"`
	Items []reportItem `json:"items"`
}

var safeCode = regexp.MustCompile(`[^a-zA-Z0-9:._#()\-가-힣 ]`)

func clean(s string, maxLen int) string {
	r := []rune(safeCode.ReplaceAllString(s, ""))
	return string(r[:min(len(r), maxLen)])
}

func newReportStore(dir string) *reportStore {
	s := &reportStore{dir: dir, day: today()}
	s.count = s.read(s.day)
	return s
}

func today() string { return time.Now().UTC().Format("2006-01-02") }

func (s *reportStore) file(day string) string { return filepath.Join(s.dir, day+".json") }

// read: 저장해 둔 하루치 카운터. 파일이 없거나 깨졌으면 비어 있다.
func (s *reportStore) read(day string) map[string]uint64 {
	counts := map[string]uint64{}
	if b, err := os.ReadFile(s.file(day)); err == nil {
		_ = json.Unmarshal(b, &counts)
	}
	return counts
}

func (s *reportStore) handleReport(w http.ResponseWriter, r *http.Request) {
	var body reportBody
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&body); err != nil {
		httpError(w, http.StatusBadRequest, "bad json")
		return
	}
	var keys []string
	for _, it := range body.Items[:min(len(body.Items), 50)] {
		v := clean(cmp.Or(it.V, body.V), 16)
		switch it.Kind {
		case "list":
			keys = append(keys, "v="+v+"|list="+clean(it.List, 60))
		case "detail":
			keys = append(keys, "v="+v+"|detail="+clean(it.Detail, 60))
			if it.EtaTotal != nil && *it.EtaTotal > 0 && it.EtaFound != nil {
				ratio := "some"
				if *it.EtaFound == 0 {
					ratio = "none"
				} else if *it.EtaFound >= *it.EtaTotal {
					ratio = "all"
				}
				keys = append(keys, "v="+v+"|eta="+ratio)
			}
		}
	}
	s.add(keys)
	w.WriteHeader(http.StatusNoContent)
}

func (s *reportStore) add(keys []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d := today(); d != s.day {
		s.flushLocked()
		s.day, s.count = d, map[string]uint64{}
	}
	for _, k := range keys {
		if len(s.count) >= 5000 && s.count[k] == 0 {
			continue // 키 폭주 방지
		}
		s.count[k]++
		s.dirty = true
	}
}

func (s *reportStore) handleStats(w http.ResponseWriter, r *http.Request) {
	day := r.URL.Query().Get("day")
	s.mu.Lock()
	today, counts := s.day, maps.Clone(s.count)
	s.mu.Unlock()
	day = cmp.Or(day, today)
	if day != today {
		counts = s.read(filepath.Base(day))
	}
	type kv struct {
		Key   string `json:"key"`
		Count uint64 `json:"count"`
	}
	out := make([]kv, 0, len(counts))
	for k, v := range counts {
		out = append(out, kv{k, v})
	}
	slices.SortFunc(out, func(a, b kv) int { return cmp.Compare(b.Count, a.Count) })
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"day": day, "items": out})
}

func (s *reportStore) flush() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.flushLocked()
}

func (s *reportStore) flushLocked() {
	if !s.dirty {
		return
	}
	b, _ := json.Marshal(s.count)
	if err := writeFileAtomic(s.file(s.day), b); err != nil {
		log.Printf("report flush: %v", err)
		return
	}
	s.dirty = false
}
