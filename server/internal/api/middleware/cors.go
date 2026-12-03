package middleware

import (
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
)

func getAllowedOriginsFromEnv() []string {
	raw := strings.TrimSpace(os.Getenv("CORS_ALLOWED_ORIGINS"))
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.ToLower(strings.TrimSpace(p))
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func extractHostname(hostPort string) string {
	hostPort = strings.TrimSpace(hostPort)
	if hostPort == "" {
		return ""
	}
	if h, _, err := net.SplitHostPort(hostPort); err == nil {
		return strings.ToLower(h)
	}
	return strings.ToLower(strings.Trim(hostPort, "[]"))
}

// IsOriginAllowed validates an HTTP or WebSocket Origin header against same-origin,
// local loopback / Capacitor app origins, and optional CORS_ALLOWED_ORIGINS whitelist.
func IsOriginAllowed(r *http.Request, origin string) bool {
	if origin == "" {
		return true
	}

	parsed, err := url.Parse(origin)
	if err != nil || parsed.Host == "" {
		return false
	}

	originLower := strings.ToLower(origin)
	originHost := strings.ToLower(parsed.Host)
	originHostname := strings.ToLower(parsed.Hostname())

	// 1. Same-origin check (supports LAN IP, reverse proxy X-Forwarded-Host, and domain)
	reqHost := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Host")))
	if reqHost == "" {
		reqHost = strings.ToLower(strings.TrimSpace(r.Host))
	}
	if reqHost != "" {
		reqHostname := extractHostname(reqHost)
		if originHost == reqHost || (reqHostname != "" && originHostname == reqHostname) {
			return true
		}
	}

	// 2. Local loopback & Capacitor WebView origins
	if originHostname == "localhost" || originHostname == "127.0.0.1" || originHostname == "::1" {
		return true
	}

	// 3. Explicit whitelist via CORS_ALLOWED_ORIGINS
	for _, item := range getAllowedOriginsFromEnv() {
		if item == "*" {
			return true
		}
		if item == originLower || item == originHost || item == originHostname {
			return true
		}
		if strings.HasPrefix(item, "*.") {
			domain := item[2:]
			if originHostname == domain || strings.HasSuffix(originHostname, "."+domain) {
				return true
			}
		}
	}

	return false
}

