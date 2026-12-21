package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHashAndVerifyPasscode(t *testing.T) {
	hashHex, saltHex, iterations, err := HashPasscode("teszt1234")
	if err != nil {
		t.Fatalf("HashPasscode failed: %v", err)
	}
	if iterations != DefaultIterations {
		t.Fatalf("expected %d iterations, got %d", DefaultIterations, iterations)
	}
	if !VerifyPasscode("teszt1234", hashHex, saltHex, iterations) {
		t.Fatal("expected valid passcode to verify")
	}
	if VerifyPasscode("rosszjelszo", hashHex, saltHex, iterations) {
		t.Fatal("expected wrong passcode to be rejected")
	}
	if VerifyPasscode("", hashHex, saltHex, iterations) {
		t.Fatal("expected empty passcode to be rejected")
	}
}

func TestHashPasscodeMinLength(t *testing.T) {
	if _, _, _, err := HashPasscode("123"); err == nil {
		t.Fatal("expected error for short passcode")
	}
	// 4 Hungarian accented characters (multi-byte UTF-8) should succeed.
	if _, _, _, err := HashPasscode("árví"); err != nil {
		t.Fatalf("expected 4-rune Hungarian passcode to succeed, got: %v", err)
	}
}

func TestSessionCookieSecureFlag(t *testing.T) {
	// Plain HTTP LAN request must NOT set Secure flag.
	reqLAN := httptest.NewRequest(http.MethodGet, "http://192.168.1.10:8080/api/auth/login", nil)
	recLAN := httptest.NewRecorder()
	SetSessionCookie(recLAN, reqLAN, "tok1", 3600)
	cookiesLAN := recLAN.Result().Cookies()
	if len(cookiesLAN) != 1 {
		t.Fatalf("expected 1 cookie, got %d", len(cookiesLAN))
	}
	if cookiesLAN[0].Secure {
		t.Fatal("LAN HTTP cookie must not have Secure=true")
	}
	if !cookiesLAN[0].HttpOnly {
		t.Fatal("session cookie must be HttpOnly")
	}

	// Proxied HTTPS request (e.g., Tailscale Funnel) SHOULD set Secure flag.
	reqHTTPS := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/api/auth/login", nil)
	reqHTTPS.Header.Set("X-Forwarded-Proto", "https")
	recHTTPS := httptest.NewRecorder()
	SetSessionCookie(recHTTPS, reqHTTPS, "tok2", 3600)
	cookiesHTTPS := recHTTPS.Result().Cookies()
	if len(cookiesHTTPS) != 1 || !cookiesHTTPS[0].Secure {
		t.Fatal("HTTPS proxied cookie must have Secure=true")
	}
}

func TestRateLimiter(t *testing.T) {
	rl := NewRateLimiter()
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	rl.nowFn = func() time.Time { return now }

	ip := "192.168.1.50"
	for i := 0; i < 10; i++ {
		if ok, _ := rl.Allow(ip); !ok {
			t.Fatalf("attempt %d should be allowed", i+1)
		}
		rl.RecordFailure(ip)
	}
	if ok, wait := rl.Allow(ip); ok || wait <= 0 {
		t.Fatalf("11th attempt should be blocked with positive retry wait, got ok=%v wait=%v", ok, wait)
	}

	// Another IP must remain unaffected.
	if ok, _ := rl.Allow("192.168.1.51"); !ok {
		t.Fatal("unrelated IP should remain allowed")
	}

	// After 5+ minutes window elapses, attempts resume.
	now = now.Add(5*time.Minute + time.Second)
	if ok, _ := rl.Allow(ip); !ok {
		t.Fatal("IP should be allowed again after window expires")
	}

	// Reset clears failures immediately.
	for i := 0; i < 10; i++ {
		rl.RecordFailure(ip)
	}
	if ok, _ := rl.Allow(ip); ok {
		t.Fatal("IP should be blocked again before reset")
	}
	rl.Reset(ip)
	if ok, _ := rl.Allow(ip); !ok {
		t.Fatal("IP should be allowed immediately after Reset")
	}
}
