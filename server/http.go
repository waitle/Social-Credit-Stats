package main

import (
	"crypto/subtle"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// middleware: 패닉 복구 → CORS/보안 헤더 → IP별 요청 제한 → 남은 본문 비우기
func (a *App) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 본문을 남긴 채 거절하면(413, 429 등) 서버가 연결을 끊어, 보내던 쪽은 응답을 못 보고 연결 오류만 본다.
		// 저장하지 않고 버리며, 걸리는 시간은 서버의 ReadTimeout 이 제한한다.
		defer func() { _, _ = io.Copy(io.Discard, r.Body) }()
		defer func() {
			if v := recover(); v != nil {
				log.Printf("panic %s %s: %v", r.Method, r.URL.Path, v)
				httpError(w, http.StatusInternalServerError, "internal error")
			}
		}()
		h := w.Header()
		// 확장 프로그램(서비스 워커/설정 페이지)에서 호출하므로 출처를 제한하지 않는다. 쿠키/자격 증명은 쓰지 않는다.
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

// clientIP: 프록시 뒤에서는 X-Forwarded-For 의 마지막 값(바로 앞 프록시가 붙인 주소)만 믿는다. 앞쪽 값은 클라이언트가 지어낼 수 있다.
func (a *App) clientIP(r *http.Request) string {
	if a.opt.trustProxy {
		xff := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		if last := strings.TrimSpace(xff[len(xff)-1]); last != "" {
			return last
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func httpError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_, _ = w.Write([]byte(`{"error":"` + msg + `"}`))
}

func constEq(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

// writeFileAtomic: 임시 파일에 쓰고 rename → 중간에 죽어도 반쯤 쓴 파일이 남지 않는다.
func writeFileAtomic(path string, data []byte) error {
	tmp := path + ".tmp" + strconv.FormatInt(time.Now().UnixNano(), 36)
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o640)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}
