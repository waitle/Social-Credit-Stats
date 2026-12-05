// 알리 주문 통계 중앙 서버. 주문 데이터는 받지 않는다 (API·환경 변수는 README 참고).
package main

import (
	"cmp"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type options struct {
	addr, dataDir, configFile, adminToken string
	maxBackup                             int64
	ratePerMin                            int
	trustProxy                            bool
}

func optionsFromEnv() options {
	env := func(k, def string) string { return cmp.Or(os.Getenv(k), def) }
	num := func(k string, def int) int {
		if v, err := strconv.Atoi(os.Getenv(k)); err == nil && v > 0 {
			return v
		}
		return def
	}
	return options{addr: env("ADDR", ":8080"), dataDir: env("DATA_DIR", "./data"), configFile: env("CONFIG_FILE", "./config.json"),
		adminToken: os.Getenv("ADMIN_TOKEN"), maxBackup: int64(num("MAX_BACKUP_MB", 8)) << 20, ratePerMin: num("RATE_PER_MIN", 120), trustProxy: os.Getenv("TRUST_PROXY") == "1"}
}

type App struct {
	opt     options
	cfg     *configStore
	reports *reportStore
	backups *backupStore
	limiter *rateLimiter
}

func newApp(opt options) (*App, error) {
	if err := os.MkdirAll(opt.dataDir, 0o750); err != nil {
		return nil, err
	}
	cfg := &configStore{path: opt.configFile}
	if err := cfg.load(); err != nil {
		return nil, err
	}
	reports := &reportStore{dir: filepath.Join(opt.dataDir, "reports"), day: today()}
	reports.count = reports.read(reports.day)
	return &App{opt: opt, cfg: cfg, reports: reports,
		backups: &backupStore{dir: filepath.Join(opt.dataDir, "backups"), max: opt.maxBackup},
		limiter: &rateLimiter{rate: float64(opt.ratePerMin) / 60, burst: float64(opt.ratePerMin), m: map[string]bucket{}}}, nil
}

func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /v1/config", a.cfg.serve)
	mux.HandleFunc("POST /v1/report", a.reports.handleReport)
	mux.HandleFunc("GET /v1/stats", func(w http.ResponseWriter, r *http.Request) {
		if a.opt.adminToken == "" || !constEq(r.Header.Get("Authorization"), "Bearer "+a.opt.adminToken) {
			httpError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		a.reports.handleStats(w, r)
	})
	mux.HandleFunc("GET /v1/backup/{id}", a.backups.handleGet)
	mux.HandleFunc("PUT /v1/backup/{id}", a.backups.handleWrite)
	mux.HandleFunc("DELETE /v1/backup/{id}", a.backups.handleWrite)
	return a.middleware(mux)
}

// middleware: CORS/보안 헤더 → IP별 요청 제한 (확장에서 호출하므로 출처 제한 없음, 쿠키 미사용)
func (a *App) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Expose-Headers", "ETag")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		if r.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Content-Type, X-Write-Token, If-None-Match, Authorization")
			h.Set("Access-Control-Max-Age", "86400")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		cost := 1.0
		if r.Method == http.MethodPut {
			cost = 10 // 백업 업로드는 비싸게
		}
		if r.URL.Path != "/healthz" && !a.limiter.allow(a.clientIP(r), cost) {
			h.Set("Retry-After", "30")
			httpError(w, http.StatusTooManyRequests, "rate limited")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *App) clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); a.opt.trustProxy && xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// rateLimiter: IP별 토큰 버킷 (초당 rate 충전, 최대 burst). 1분마다 10분 넘게 조용한 IP 를 지운다.
type rateLimiter struct {
	mu          sync.Mutex
	rate, burst float64
	m           map[string]bucket
	swept       time.Time
}

type bucket struct {
	tokens float64
	last   time.Time
}

func (rl *rateLimiter) allow(key string, cost float64) bool {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()
	if now.Sub(rl.swept) > time.Minute {
		for k, b := range rl.m {
			if now.Sub(b.last) > 10*time.Minute {
				delete(rl.m, k)
			}
		}
		rl.swept = now
	}
	b := rl.m[key] // 처음 보는 IP 는 last 가 0 이라 burst 까지 가득 찬다
	b.tokens = min(rl.burst, b.tokens+now.Sub(b.last).Seconds()*rl.rate)
	b.last = now
	ok := b.tokens >= cost
	if ok {
		b.tokens -= cost
	}
	rl.m[key] = b
	return ok
}

func httpError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func constEq(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

// writeFileAtomic: (폴더를 만들고) 임시 파일에 쓰고 rename → 중간에 죽어도 반쯤 쓴 파일이 남지 않는다.
func writeFileAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".tmp*")
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err = errors.Join(err, f.Sync(), f.Close(), os.Chmod(f.Name(), 0o640)); err == nil {
		err = os.Rename(f.Name(), path)
	}
	if err != nil {
		_ = os.Remove(f.Name())
	}
	return err
}

func main() {
	opt := optionsFromEnv()
	app, err := newApp(opt)
	if err != nil {
		log.Fatalf("start: %v", err)
	}
	srv := &http.Server{Addr: opt.addr, Handler: app.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second,
		WriteTimeout: 30 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() { // 10초마다 설정 파일 변경 확인 + 보고 카운터 저장
		for t := time.NewTicker(10 * time.Second); ; <-t.C {
			app.cfg.reloadIfChanged()
			app.reports.flush()
		}
	}()
	go func() {
		log.Printf("listening on %s (data=%s, config=%s)", opt.addr, opt.dataDir, opt.configFile)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("listen: %v", err)
		}
	}()
	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	app.reports.flush()
	log.Print("stopped")
}
