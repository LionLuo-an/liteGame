package middleware

import (
	"net/http/httptest"
	"testing"
)

func TestIsOriginAllowed(t *testing.T) {
	req := httptest.NewRequest("POST", "http://192.168.1.100:8666/api/auth/login", nil)
	req.Host = "192.168.1.100:8666"

	if !IsOriginAllowed(req, "") {
		t.Errorf("empty origin should be allowed")
	}
	if !IsOriginAllowed(req, "http://192.168.1.100:8666") {
		t.Errorf("same-origin should be allowed")
	}
	if !IsOriginAllowed(req, "http://localhost:5173") {
		t.Errorf("localhost should be allowed")
	}
	if !IsOriginAllowed(req, "capacitor://localhost") {
		t.Errorf("capacitor://localhost should be allowed")
	}
	if IsOriginAllowed(req, "http://evil-attacker.com") {
		t.Errorf("evil-attacker.com must be blocked")
	}

	t.Setenv("CORS_ALLOWED_ORIGINS", "*.example.com,https://app.custom.org")
	if !IsOriginAllowed(req, "https://game.example.com") {
		t.Errorf("wildcard whitelist should be allowed")
	}
	if !IsOriginAllowed(req, "https://app.custom.org") {
		t.Errorf("exact whitelist should be allowed")
	}
	if IsOriginAllowed(req, "https://badexample.com") {
		t.Errorf("non-matching domain should be blocked")
	}
}

