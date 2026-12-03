package services

import (
	"math"
	"strings"
	"sync"
	"time"
)

const (
	maxAccountAttempts = 5
	maxIPAttempts      = 10
	lockDuration       = 15 * time.Minute
)

type attemptRecord struct {
	count       int
	lockedUntil time.Time
	lastAttempt time.Time
}

type LockStatus struct {
	Locked           bool
	Reason           string // "account" or "ip"
	RemainingMinutes int
	RemainingAttempt int
}

type LoginSecurityManager struct {
	mu          sync.Mutex
	accountFail map[string]*attemptRecord
	ipFail      map[string]*attemptRecord
}

var LoginSecurity = &LoginSecurityManager{
	accountFail: make(map[string]*attemptRecord),
	ipFail:      make(map[string]*attemptRecord),
}

func normalizeUsernameKey(username string) string {
	return strings.ToLower(strings.TrimSpace(username))
}

func remainingMinutes(until time.Time, now time.Time) int {
	mins := int(math.Ceil(until.Sub(now).Minutes()))
	if mins < 1 {
		return 1
	}
	return mins
}

func (m *LoginSecurityManager) cleanupLocked(now time.Time) {
	expireAfter := lockDuration * 2
	for k, v := range m.accountFail {
		if (v.lockedUntil.IsZero() || now.After(v.lockedUntil)) && now.Sub(v.lastAttempt) > expireAfter {
			delete(m.accountFail, k)
		}
	}
	for k, v := range m.ipFail {
		if (v.lockedUntil.IsZero() || now.After(v.lockedUntil)) && now.Sub(v.lastAttempt) > expireAfter {
			delete(m.ipFail, k)
		}
	}
}

// IsLocked checks whether the client IP or account is currently locked out.
func (m *LoginSecurityManager) IsLocked(clientIP, username string) LockStatus {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now()
	m.cleanupLocked(now)

	if rec, ok := m.ipFail[clientIP]; ok && !rec.lockedUntil.IsZero() {
		if now.Before(rec.lockedUntil) {
			return LockStatus{
				Locked:           true,
				Reason:           "ip",
				RemainingMinutes: remainingMinutes(rec.lockedUntil, now),
			}
		}
		delete(m.ipFail, clientIP)
	}

	userKey := normalizeUsernameKey(username)
	if userKey != "" {
		if rec, ok := m.accountFail[userKey]; ok && !rec.lockedUntil.IsZero() {
			if now.Before(rec.lockedUntil) {
				return LockStatus{
					Locked:           true,
					Reason:           "account",
					RemainingMinutes: remainingMinutes(rec.lockedUntil, now),
				}
			}
			delete(m.accountFail, userKey)
		}
	}

	return LockStatus{Locked: false}
}

// RecordFailure records a failed login attempt for both IP and account.
func (m *LoginSecurityManager) RecordFailure(clientIP, username string) LockStatus {
	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now()

	// 1. IP counter
	ipRec, ok := m.ipFail[clientIP]
	if !ok {
		ipRec = &attemptRecord{}
		m.ipFail[clientIP] = ipRec
	}
	if !ipRec.lockedUntil.IsZero() && now.After(ipRec.lockedUntil) {
		ipRec.count = 0
		ipRec.lockedUntil = time.Time{}
	}
	ipRec.count++
	ipRec.lastAttempt = now
	if ipRec.count >= maxIPAttempts {
		ipRec.lockedUntil = now.Add(lockDuration)
		return LockStatus{
			Locked:           true,
			Reason:           "ip",
			RemainingMinutes: remainingMinutes(ipRec.lockedUntil, now),
		}
	}

	// 2. Account counter
	remaining := maxAccountAttempts
	userKey := normalizeUsernameKey(username)
	if userKey != "" {
		accRec, ok := m.accountFail[userKey]
		if !ok {
			accRec = &attemptRecord{}
			m.accountFail[userKey] = accRec
		}
		if !accRec.lockedUntil.IsZero() && now.After(accRec.lockedUntil) {
			accRec.count = 0
			accRec.lockedUntil = time.Time{}
		}
		accRec.count++
		accRec.lastAttempt = now
		if accRec.count >= maxAccountAttempts {
			accRec.lockedUntil = now.Add(lockDuration)
			return LockStatus{
				Locked:           true,
				Reason:           "account",
				RemainingMinutes: remainingMinutes(accRec.lockedUntil, now),
			}
		}
		remaining = maxAccountAttempts - accRec.count
	}

	return LockStatus{
		Locked:           false,
		RemainingAttempt: remaining,
	}
}

// RecordSuccess clears failure counters for the IP and account on successful login.
func (m *LoginSecurityManager) RecordSuccess(clientIP, username string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	delete(m.ipFail, clientIP)
	userKey := normalizeUsernameKey(username)
	if userKey != "" {
		delete(m.accountFail, userKey)
	}
}

