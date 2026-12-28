package main

import (
	"sync"
	"time"
)

// rateLimiter: IP별 토큰 버킷. 1분에 perMin 만큼 다시 찬다.
type rateLimiter struct {
	perMin  float64
	mu      sync.Mutex
	buckets map[string]*bucket
}

type bucket struct {
	tokens float64
	last   time.Time
}

func (rl *rateLimiter) allow(key string, cost float64) bool {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()
	b := rl.buckets[key]
	if b == nil {
		b = &bucket{tokens: rl.perMin, last: now}
		rl.buckets[key] = b
	}
	b.tokens = min(b.tokens+now.Sub(b.last).Minutes()*rl.perMin, rl.perMin)
	b.last = now
	if b.tokens < cost {
		return false
	}
	b.tokens -= cost
	return true
}

// cleanup: 10분 넘게 조용한 IP 의 버킷을 지워 메모리를 일정하게 유지한다.
func (rl *rateLimiter) cleanup() {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	for k, b := range rl.buckets {
		if time.Since(b.last) > 10*time.Minute {
			delete(rl.buckets, k)
		}
	}
}
