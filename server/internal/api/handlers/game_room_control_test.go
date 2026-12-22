package handlers

import (
	"encoding/json"
	"testing"
)

func TestGameWSControls(t *testing.T) {
	setupGameTestEnv(t)
	a, b, c := newTestGameConn(10, 1, "a"), newTestGameConn(10, 2, "b"), newTestGameConn(10, 3, "c")
	gameHub.mu.Lock()
	defer gameHub.mu.Unlock()
	gameHub.createRoomLocked(a, gameCreateRoomReq{MaxPlayers: 4, ManualStart: true})
	join := gameJoinRoomReq{Code: a.roomCode}
	if _, err, _ := gameHub.joinRoomLocked(b, join); err != "" {
		t.Fatal(err)
	}
	check := func(p *gameConn, op, data, want string) {
		t.Helper()
		_, got, _ := gameHub.manageRoomLocked(p, gameWSMessage{Type: "room." + op, Data: json.RawMessage(data)})
		if got != want {
			t.Fatalf("%s got %s want %s", op, got, want)
		}
	}
	check(b, "info", "", "")
	check(b, "kick", "{}", "HOST_ONLY")
	check(a, "update", `{"maxPlayers":1}`, "INVALID_PARAM")
	check(a, "update", `{"minPlayers":2,"name":"test"}`, "")
	check(a, "lock", `{"locked":true}`, "")
	if _, err, _ := gameHub.joinRoomLocked(c, join); err != "ROOM_LOCKED" {
		t.Fatal(err)
	}
	check(a, "start", "", "")
	check(a, "restart", "", "")
	check(a, "end", "", "")
	check(a, "transfer", `{"userId":2}`, "")
	check(b, "kick", `{"userId":1}`, "")
	check(a, "info", "", "NOT_IN_ROOM")
	check(b, "dismiss", "", "")
	if b.roomCode != "" {
		t.Fatal("still joined")
	}
}

func TestGameWSMatchedResume(t *testing.T) {
	setupGameTestEnv(t)
	a, b := newTestGameConn(10, 1, "a"), newTestGameConn(10, 2, "b")
	gameHub.mu.Lock()
	gameHub.matchJoinLocked(a, "test", 2)
	gameHub.matchJoinLocked(b, "test", 2)
	gameHub.setReadyLocked(a, true)
	gameHub.mu.Unlock()
	if a.resumeToken == "" || b.resumeToken == "" || a.resumeToken == b.resumeToken {
		t.Fatal("invalid tokens")
	}
	gameHub.removeConn(a)
	next := newTestGameConn(10, 1, "a")
	resume := func(token string) {
		data, _ := json.Marshal(gameResumeReq{Code: b.roomCode, ResumeToken: token})
		handleGameWSMessage(next, gameWSMessage{Type: "room.resume", Data: data})
	}
	resume(b.resumeToken)
	if next.roomCode != "" {
		t.Fatal("accepted another token")
	}
	resume(a.resumeToken)
	if next.roomCode == "" || !next.ready {
		t.Fatal("failed to restore seat")
	}
}
