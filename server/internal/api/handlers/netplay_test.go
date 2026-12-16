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

	// Drain connect acknowledgments and roster updates before checking relay direction.
	for len(host.Send) > 0 {
		<-host.Send
	}
	for len(guest.Send) > 0 {
		<-guest.Send
	}
	relay := func(from, to *NetplayPlayer, payload string) {
		t.Helper()
		handleNetplayEmit(from, netplayWireMessage{Type: "emit", Event: "data-message", Data: json.RawMessage(payload)})
		if len(from.Send) != 0 || len(to.Send) != 1 {
			t.Fatalf("wrong recipients for %s", payload)
		}
		var msg netplayWireMessage
		if err := json.Unmarshal(<-to.Send, &msg); err != nil || msg.Event != "data-message" || string(msg.Data) != payload {
			t.Fatalf("bad relay: %s", msg.Data)
		}
	}
	relay(host, guest, `{"rtc":{"session":"a","type":"offer"}}`)
	relay(guest, host, `{"rtc":{"session":"a","type":"answer"}}`)
	relay(guest, host, `{"remote_input":{"index":7,"value":1}}`)
	relay(guest, host, `{"request_stream":true}`)
	removePlayerFromNetplayRoom(guest)
	if len(host.Send) != 1 || guest.RoomID != "" {
		t.Fatal("guest exit did not update host")
	}
	<-host.Send
	second := &NetplayPlayer{Send: make(chan []byte, 16)}
	handleNetplayEmit(second, netplayWireMessage{Type: "emit", ID: 4, Event: "join-room", Data: goodJoinData})
	if second.RoomID != "room_test_1" {
		t.Fatal("could not rejoin")
	}
	removePlayerFromNetplayRoom(guest)
	if len(netplayMgr.Rooms["room_test_1"].Players) != 2 {
		t.Fatal("old guest cleanup evicted new guest")
	}
	<-second.Send
	// Host leaving disbands the room
	removePlayerFromNetplayRoom(host)
	if len(second.Send) != 1 || second.RoomID != "" {
		t.Fatal("host exit did not disconnect guest")
	}
	var closed netplayWireMessage
	if json.Unmarshal(<-second.Send, &closed) != nil || closed.Event != "disconnect" {
		t.Fatal("missing disconnect")
	}
	netplayMgr.mu.RLock()
	if len(netplayMgr.Rooms) != 0 {
		netplayMgr.mu.RUnlock()
		t.Fatalf("expected room to be disbanded when host leaves")
	}
	netplayMgr.mu.RUnlock()
}
