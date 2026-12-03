package services

import "testing"

func TestLoginSecurityAccountAndIPLockout(t *testing.T) {
	mgr := &LoginSecurityManager{
		accountFail: make(map[string]*attemptRecord),
		ipFail:      make(map[string]*attemptRecord),
	}

	// Account locks on 5th failure
	for i := 1; i <= 4; i++ {
		st := mgr.RecordFailure("10.0.0.1", "Alice")
		if st.Locked {
			t.Fatalf("expected not locked on attempt %d", i)
		}
	}
	st := mgr.RecordFailure("10.0.0.1", "alice")
	if !st.Locked || st.Reason != "account" {
		t.Fatalf("expected account lock on 5th failure, got %+v", st)
	}
	if !mgr.IsLocked("10.0.0.2", "ALICE").Locked {
		t.Fatalf("expected account lock across different IPs and case-insensitive username")
	}

	// IP locks on 10th failure across different usernames
	ip := "192.168.1.50"
	for i := 1; i <= 9; i++ {
		res := mgr.RecordFailure(ip, "user_"+string(rune('a'+i)))
		if res.Locked {
			t.Fatalf("expected IP not locked on attempt %d", i)
		}
	}
	res := mgr.RecordFailure(ip, "user_final")
	if !res.Locked || res.Reason != "ip" {
		t.Fatalf("expected IP lock on 10th failure, got %+v", res)
	}
	if !mgr.IsLocked(ip, "other_user").Locked {
		t.Fatalf("expected IP to be locked for any username")
	}

	// RecordSuccess clears counters
	mgr.RecordSuccess("10.0.0.1", "alice")
	if mgr.IsLocked("10.0.0.1", "alice").Locked {
		t.Fatalf("expected lock cleared after RecordSuccess")
	}
}

