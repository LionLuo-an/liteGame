package main

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// Include directly connected IPv6 LANs using globally routed addresses.
func accessHandler(next http.Handler, v4, v6 bool) http.Handler {
	var local6 []netip.Prefix
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		p, err := netip.ParsePrefix(a.String())
		if err == nil && p.Addr().Is6() && p.Bits() >= 64 {
			local6 = append(local6, p)
		}
	}
	allowed := func(raw string) bool {
		ip, err := netip.ParseAddr(raw)
		if err != nil {
			ap, e := netip.ParseAddrPort(raw)
			if e != nil {
				return false
			}
			ip = ap.Addr()
		}
		ip = ip.Unmap().WithZone("")
		if ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
			return true
		}
		if ip.Is4() {
			return v4
		}
		for _, p := range local6 {
			if p.Contains(ip) {
				return true
			}
		}
		return v6
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Forwarding headers can only restrict access, never authorize a blocked peer.
		ok := allowed(r.RemoteAddr)
		for _, name := range []string{"X-Forwarded-For", "X-Real-IP"} {
			for _, line := range r.Header.Values(name) {
				for _, src := range strings.Split(line, ",") {
					ok = ok && allowed(strings.TrimSpace(src))
				}
			}
		}
		if !ok {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
