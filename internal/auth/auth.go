package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultIterations follows OWASP guidance for PBKDF2-HMAC-SHA256.
	DefaultIterations = 210000
	saltBytes         = 16
	keyBytes          = 32
	tokenBytes        = 32

	// SessionCookieName is the HTTP-only cookie storing the active session token.
	SessionCookieName = "webdb_session"

	// SessionTTL is the default validity window for a signed-in browser session.
	SessionTTL = 30 * 24 * time.Hour

	defaultMaxFailures = 10
	defaultWindow      = 5 * time.Minute
)

// HashPasscode derives a PBKDF2-HMAC-SHA256 hash using a random salt.
func HashPasscode(passcode string) (hashHex, saltHex string, iterations int, err error) {
	if len([]rune(passcode)) < 4 {
		return "", "", 0, errors.New("a jelszónak legalább 4 karakter hosszúnak kell lennie")
	}
	salt := make([]byte, saltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", "", 0, err
	}
	iterations = DefaultIterations
	key, err := pbkdf2.Key(sha256.New, passcode, salt, iterations, keyBytes)
	if err != nil {
		return "", "", 0, err
	}
	return hex.EncodeToString(key), hex.EncodeToString(salt), iterations, nil
}

// VerifyPasscode checks a candidate passcode against a stored PBKDF2 hash in constant time.
func VerifyPasscode(passcode, hashHex, saltHex string, iterations int) bool {
	if passcode == "" || hashHex == "" || saltHex == "" || iterations <= 0 {
		return false
	}
	salt, err := hex.DecodeString(saltHex)
	if err != nil {
		return false
	}
	expected, err := hex.DecodeString(hashHex)
	if err != nil || len(expected) == 0 {
		return false
	}
	derived, err := pbkdf2.Key(sha256.New, passcode, salt, iterations, len(expected))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(derived, expected) == 1
}

// NewSessionToken generates a cryptographically random raw session token and its SHA-256 hash.
func NewSessionToken() (rawToken, tokenHashHex string, err error) {
	buf := make([]byte, tokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	rawToken = base64.RawURLEncoding.EncodeToString(buf)
	return rawToken, HashToken(rawToken), nil
}

// HashToken returns the SHA-256 hex digest of a raw session token.
func HashToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

func isHTTPSRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	proto := r.Header.Get("X-Forwarded-Proto")
	if proto == "" {
		return false
	}
	first := strings.TrimSpace(strings.Split(proto, ",")[0])
	return strings.EqualFold(first, "https")
}

// SetSessionCookie writes the session cookie with LAN-HTTP-compatible Secure detection.
func SetSessionCookie(w http.ResponseWriter, r *http.Request, rawToken string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPSRequest(r),
	})
}

// ClearSessionCookie deletes the session cookie in the caller's browser.
func ClearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		Expires:  time.Unix(0, 0),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPSRequest(r),
	})
}

// ClientIP extracts the remote host IP without port.
func ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return strings.TrimSpace(r.RemoteAddr)
	}
	return host
}

// RateLimiter protects login endpoints against repeated brute-force attempts per IP.
type RateLimiter struct {
	mu          sync.Mutex
	maxFailures int
	window      time.Duration
	nowFn       func() time.Time
	attempts    map[string][]time.Time
}

// NewRateLimiter creates a sliding-window per-IP failure limiter (10 failures / 5 minutes).
func NewRateLimiter() *RateLimiter {
	return &RateLimiter{
		maxFailures: defaultMaxFailures,
		window:      defaultWindow,
		nowFn:       time.Now,
		attempts:    make(map[string][]time.Time),
	}
}

func (rl *RateLimiter) pruneLocked(ip string, now time.Time) []time.Time {
	cutoff := now.Add(-rl.window)
	list := rl.attempts[ip]
	kept := list[:0]
	for _, ts := range list {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) == 0 {
		delete(rl.attempts, ip)
		return nil
	}
	rl.attempts[ip] = kept
	return kept
}

// Allow checks whether the IP may attempt authentication right now.
func (rl *RateLimiter) Allow(ip string) (bool, time.Duration) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := rl.nowFn()
	list := rl.pruneLocked(ip, now)
	if len(list) < rl.maxFailures {
		return true, 0
	}
	retryAt := list[0].Add(rl.window)
	wait := retryAt.Sub(now)
	if wait < time.Second {
		wait = time.Second
	}
	return false, wait
}

// RecordFailure records a failed authentication attempt for the given IP.
func (rl *RateLimiter) RecordFailure(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := rl.nowFn()
	list := rl.pruneLocked(ip, now)
	rl.attempts[ip] = append(list, now)
}

// Reset clears failure history for the given IP after a successful login.
func (rl *RateLimiter) Reset(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	delete(rl.attempts, ip)
}
