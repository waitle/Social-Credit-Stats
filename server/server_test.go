package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testApp(t testing.TB, rate int) (*App, http.Handler) {
	t.Helper()
	dir := t.TempDir()
	cfg := filepath.Join(dir, "config.json")
	if err := os.WriteFile(cfg, []byte(`{"latestVersion":"2.0.0","flags":{"disableFastList":false},"parser":{"etaLabels":["도착\\s*보장"]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	app, err := newApp(options{dataDir: filepath.Join(dir, "data"), configFile: cfg, adminToken: "secret", maxBackup: 1 << 20, ratePerMin: rate})
	if err != nil {
		t.Fatal(err)
	}
	return app, app.routes()
}

func do(h http.Handler, method, path string, body []byte, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestConfigEtagAndGzip(t *testing.T) {
	_, h := testApp(t, 1000)
	r := do(h, "GET", "/v1/config", nil, nil)
	if r.Code != 200 || !strings.Contains(r.Body.String(), `"latestVersion":"2.0.0"`) {
		t.Fatalf("config: %d %s", r.Code, r.Body.String())
	}
	etag := r.Header().Get("ETag")
	if etag == "" || r.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("missing etag or cors")
	}
	if r2 := do(h, "GET", "/v1/config", nil, map[string]string{"If-None-Match": etag}); r2.Code != 304 {
		t.Fatalf("want 304, got %d", r2.Code)
	}
	r3 := do(h, "GET", "/v1/config", nil, map[string]string{"Accept-Encoding": "gzip"})
	zr, err := gzip.NewReader(r3.Body)
	if err != nil {
		t.Fatal(err)
	}
	plain, _ := io.ReadAll(zr)
	if r3.Header().Get("Content-Encoding") != "gzip" || !bytes.Contains(plain, []byte("etaLabels")) {
		t.Fatal("gzip body mismatch")
	}
}

func TestConfigMissingFileUsesDefault(t *testing.T) {
	dir := t.TempDir()
	app, err := newApp(options{dataDir: dir, configFile: filepath.Join(dir, "none.json"), maxBackup: 1 << 20, ratePerMin: 100})
	if err != nil {
		t.Fatal(err)
	}
	if r := do(app.routes(), "GET", "/v1/config", nil, nil); r.Code != 200 || !strings.Contains(r.Body.String(), "flags") {
		t.Fatalf("default config: %d %s", r.Code, r.Body.String())
	}
}

func TestReportAndStats(t *testing.T) {
	app, h := testApp(t, 1000)
	body := []byte(`{"v":"2.0.0","items":[{"kind":"list","list":"fail:learn(#)"},{"kind":"list","list":"fail:learn(#)"},{"kind":"detail","detail":"saved","etaFound":0,"etaTotal":5},{"kind":"list","list":"<script>alert(1)</script>"}]}`)
	if r := do(h, "POST", "/v1/report", body, nil); r.Code != 204 {
		t.Fatalf("report: %d", r.Code)
	}
	if r := do(h, "GET", "/v1/stats", nil, nil); r.Code != 401 {
		t.Fatalf("stats without token: %d", r.Code)
	}
	r := do(h, "GET", "/v1/stats", nil, map[string]string{"Authorization": "Bearer secret"})
	s := r.Body.String()
	if r.Code != 200 || !strings.Contains(s, `"v=2.0.0|list=fail:learn(#)","count":2`) || !strings.Contains(s, "eta=none") || strings.Contains(s, "<script>") {
		t.Fatalf("stats: %s", s)
	}
	app.reports.flush()
	if _, err := os.Stat(app.reports.file(app.reports.day)); err != nil {
		t.Fatalf("flush file: %v", err)
	}
}

func TestBackupLifecycle(t *testing.T) {
	_, h := testApp(t, 1000)
	id := strings.Repeat("ab", 32)
	tok := strings.Repeat("cd", 32)
	other := strings.Repeat("ef", 32)
	blob := append([]byte("AESB1"), bytes.Repeat([]byte{7}, 64)...)

	if r := do(h, "PUT", "/v1/backup/"+id, blob, map[string]string{"X-Write-Token": tok}); r.Code != 201 {
		t.Fatalf("create: %d %s", r.Code, r.Body.String())
	}
	if r := do(h, "PUT", "/v1/backup/"+id, blob, map[string]string{"X-Write-Token": other}); r.Code != 403 {
		t.Fatalf("overwrite with wrong token: %d", r.Code)
	}
	if r := do(h, "PUT", "/v1/backup/"+id, append(blob, 1), map[string]string{"X-Write-Token": tok}); r.Code != 204 {
		t.Fatalf("update: %d", r.Code)
	}
	r := do(h, "GET", "/v1/backup/"+id, nil, nil)
	if r.Code != 200 || r.Body.Len() != len(blob)+1 {
		t.Fatalf("get: %d len %d", r.Code, r.Body.Len())
	}
	if r := do(h, "PUT", "/v1/backup/"+id, []byte("plain text, not encrypted"), map[string]string{"X-Write-Token": tok}); r.Code != 400 {
		t.Fatalf("plaintext should be rejected: %d", r.Code)
	}
	if r := do(h, "GET", "/v1/backup/../../etc/passwd", nil, nil); r.Code == 200 {
		t.Fatal("path traversal")
	}
	if r := do(h, "PUT", "/v1/backup/"+id, append([]byte("AESB1"), make([]byte, 2<<20)...), map[string]string{"X-Write-Token": tok}); r.Code != 413 {
		t.Fatalf("too large: %d", r.Code)
	}
	if r := do(h, "DELETE", "/v1/backup/"+id, nil, map[string]string{"X-Write-Token": other}); r.Code != 403 {
		t.Fatalf("delete wrong token: %d", r.Code)
	}
	if r := do(h, "DELETE", "/v1/backup/"+id, nil, map[string]string{"X-Write-Token": tok}); r.Code != 204 {
		t.Fatalf("delete: %d", r.Code)
	}
	if r := do(h, "GET", "/v1/backup/"+id, nil, nil); r.Code != 404 {
		t.Fatalf("after delete: %d", r.Code)
	}
}

func TestRateLimitAndPreflight(t *testing.T) {
	_, h := testApp(t, 5)
	if r := do(h, "OPTIONS", "/v1/backup/x", nil, nil); r.Code != 204 || !strings.Contains(r.Header().Get("Access-Control-Allow-Headers"), "X-Write-Token") {
		t.Fatalf("preflight: %d", r.Code)
	}
	ok := 0
	for i := 0; i < 10; i++ {
		if do(h, "GET", "/v1/config", nil, nil).Code == 200 {
			ok++
		}
	}
	if ok != 5 {
		t.Fatalf("rate limit allowed %d of 10 (want 5)", ok)
	}
	if r := do(h, "GET", "/healthz", nil, nil); r.Code != 200 {
		t.Fatal("healthz must not be rate limited")
	}
}

func TestConfigReload(t *testing.T) {
	app, h := testApp(t, 1000)
	time.Sleep(10 * time.Millisecond)
	if err := os.WriteFile(app.cfg.path, []byte(`{"latestVersion":"2.1.0"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := app.cfg.load(); err != nil {
		t.Fatal(err)
	}
	if r := do(h, "GET", "/v1/config", nil, nil); !strings.Contains(r.Body.String(), "2.1.0") {
		t.Fatalf("reload: %s", r.Body.String())
	}
	if err := os.WriteFile(app.cfg.path, []byte(`{broken`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := app.cfg.load(); err == nil {
		t.Fatal("broken config should fail")
	}
	if r := do(h, "GET", "/v1/config", nil, nil); !strings.Contains(r.Body.String(), "2.1.0") {
		t.Fatal("previous config must be kept on failure")
	}
}

func BenchmarkConfigGzip(b *testing.B) {
	_, h := testApp(b, 1<<30)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		req := httptest.NewRequest("GET", "/v1/config", nil)
		req.Header.Set("Accept-Encoding", "gzip")
		for pb.Next() {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
		}
	})
}

func BenchmarkReport(b *testing.B) {
	_, h := testApp(b, 1<<30)
	body := []byte(`{"v":"2.0.0","items":[{"kind":"list","list":"done"},{"kind":"detail","detail":"saved","etaFound":3,"etaTotal":3}]}`)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			req := httptest.NewRequest("POST", "/v1/report", bytes.NewReader(body))
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
		}
	})
}

func TestBackupEtagTellsContentsApart(t *testing.T) {
	_, h := testApp(t, 1000)
	put := func(fill byte) string {
		blob := append([]byte("AESB1"), bytes.Repeat([]byte{fill}, 64)...)
		return do(h, "PUT", "/v1/backup/"+strings.Repeat("ab", 32), blob, map[string]string{"X-Write-Token": strings.Repeat("cd", 32)}).Header().Get("ETag")
	}
	a, b, again := put(1), put(2), put(1)
	if a == "" || a == b || a != again {
		t.Fatalf("etag: %s %s %s", a, b, again)
	}
}

// 본문이 있는데 토큰이 없으면 아무나 새 토큰으로 가로챌 수 있다. 저장·삭제가 중간에 실패해도 토큰이 남아야 한다.
func TestBackupKeepsOwnerWhenStorageFails(t *testing.T) {
	app, h := testApp(t, 1000)
	id := strings.Repeat("ab", 32)
	owner, other := map[string]string{"X-Write-Token": strings.Repeat("cd", 32)}, map[string]string{"X-Write-Token": strings.Repeat("ef", 32)}
	body := append([]byte("AESB1"), make([]byte, 64)...)
	// 본문 자리에 비어 있지 않은 폴더를 두면 본문 쓰기와 삭제만 실패한다
	blob, _ := app.backups.paths(id)
	if err := os.MkdirAll(filepath.Join(blob, "x"), 0o750); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"PUT", "DELETE"} {
		if r := do(h, method, "/v1/backup/"+id, body, owner); r.Code != 500 {
			t.Fatalf("%s with broken storage: %d", method, r.Code)
		}
		if r := do(h, "PUT", "/v1/backup/"+id, body, other); r.Code != 403 {
			t.Fatalf("other token after failed %s: %d", method, r.Code)
		}
	}
	if err := os.RemoveAll(blob); err != nil {
		t.Fatal(err)
	}
	if r := do(h, "PUT", "/v1/backup/"+id, body, owner); r.Code/100 != 2 {
		t.Fatalf("owner retry: %d", r.Code)
	}
}

func TestClientIPBehindProxy(t *testing.T) {
	app, h := testApp(t, 5)
	app.opt.trustProxy = true
	get := func(xff ...string) int {
		req := httptest.NewRequest("GET", "/v1/config", nil)
		req.Header["X-Forwarded-For"] = xff
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	ok := 0
	for i := range 10 { // 클라이언트가 앞에 가짜 주소를 붙여도 프록시가 끝에 붙인 주소로 센다
		fake := fmt.Sprintf("10.0.0.%d", i)
		if get(fake+", 203.0.113.7") == 200 {
			ok++
		}
		if get(fake, "203.0.113.7") == 200 {
			ok++
		}
	}
	if ok != 5 {
		t.Fatalf("spoofed X-Forwarded-For allowed %d (want 5)", ok)
	}
	if get("203.0.113.8") != 200 {
		t.Fatal("another client must have its own limit")
	}
}

func TestReportKeyKeepsWholeCharacters(t *testing.T) {
	if got := clean("a"+strings.Repeat("가", 80), 60); got != "a"+strings.Repeat("가", 59) {
		t.Fatalf("clean: %q", got)
	}
}

// 본문을 다 읽지 않고 거절하면 보내던 쪽은 응답 대신 연결 끊김을 본다. 실제 연결로 확인한다.
func TestRejectedUploadGetsResponse(t *testing.T) {
	_, h := testApp(t, 15)
	srv := httptest.NewServer(h)
	defer srv.Close()
	for i, want := range []int{413, 429} { // 업로드 1번의 비용이 10이라 두 번째는 요청 제한에 걸린다
		conn, err := net.Dial("tcp", srv.Listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		const size = 32 << 20
		fmt.Fprintf(conn, "PUT /v1/backup/%s HTTP/1.1\r\nHost: x\r\nX-Write-Token: %s\r\nContent-Length: %d\r\n\r\n",
			strings.Repeat("ab", 32), strings.Repeat("cd", 32), size)
		if _, err := io.CopyN(conn, zeros{}, size); err != nil {
			t.Fatalf("upload %d: %v", i, err)
		}
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil || res.StatusCode != want {
			t.Fatalf("upload %d: want %d, got %v %v", i, want, res, err)
		}
		conn.Close()
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }
