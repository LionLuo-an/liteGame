package handlers

import (
	"encoding/json"
	"testing"
)

func TestNetplayRoomLifecycle(t *testing.T) {
	// Reset manager for isolated test
	netplayMgr.mu.Lock()
	netplayMgr.Rooms = make(map[string]*NetplayRoom)
	netplayMgr.mu.Unlock()

	host := &NetplayPlayer{Send: make(chan []byte, 16)}
	guest := &NetplayPlayer{Send: make(chan []byte, 16)}

	openData, _ := json.Marshal(map[string]interface{}{
		"extra": map[string]interface{}{
			"sessionid":   "room_test_1",
			"userid":      "u1",
			"room_name":   "测试房间",
			"player_name": "HostUser",
			"rom_name":    "contra.nes",
			"game_id":     float64(1),
		},
		"maxPlayers": 2,
		"password":   "1234",
	})
	handleNetplayEmit(host, netplayWireMessage{Type: "emit", ID: 1, Event: "open-room", Data: openData})

	netplayMgr.mu.RLock()
	if len(netplayMgr.Rooms) != 1 {
		netplayMgr.mu.RUnlock()
		t.Fatalf("expected 1 room, got %d", len(netplayMgr.Rooms))
	}
	netplayMgr.mu.RUnlock()

	// Wrong password should fail
	badJoinData, _ := json.Marshal(map[string]interface{}{
		"extra": map[string]interface{}{
			"sessionid":   "room_test_1",
			"userid":      "u2",
			"player_name": "GuestUser",
		},
		"password": "wrong",
	})
	handleNetplayEmit(guest, netplayWireMessage{Type: "emit", ID: 2, Event: "join-room", Data: badJoinData})
	if guest.RoomID != "" {
		t.Fatalf("expected guest not to join with wrong password")
	}

	// Correct password should succeed
	goodJoinData, _ := json.Marshal(map[string]interface{}{
		"extra": map[string]interface{}{
			"sessionid":   "room_test_1",
			"userid":      "u2",
			"player_name": "GuestUser",
		},
		"password": "1234",
	})
	handleNetplayEmit(guest, netplayWireMessage{Type: "emit", ID: 3, Event: "join-room", Data: goodJoinData})
	if guest.RoomID != "room_test_1" {
		t.Fatalf("expected guest to join room_test_1, got %q", guest.RoomID)
	}

	// Host leaving disbands the room
	removePlayerFromNetplayRoom(host)
	netplayMgr.mu.RLock()
	if len(netplayMgr.Rooms) != 0 {
		netplayMgr.mu.RUnlock()
		t.Fatalf("expected room to be disbanded when host leaves")
	}
	netplayMgr.mu.RUnlock()
}

