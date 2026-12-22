package handlers

import (
	"github.com/gin-gonic/gin"
	"testing"
)

func TestGameCommunity(t *testing.T) {
	router := setupGameTestEnv(t)
	call := func(user int, method, path string, b any, want int) map[string]any {
		t.Helper()
		code, body := gameTestDo(t, router, user, method, "/api/game/"+path, b)
		if code != want {
			t.Fatalf("%s user=%d got %d want %d: %v", path, user, code, want, body)
		}
		data, _ := body["data"].(map[string]any)
		return data
	}
	for id, v := range []string{"public", "friends", "private"} {
		call(id+1, "PUT", "10/profile", gin.H{"visibility": v, "data": gin.H{"level": id + 1, "farm": "test"}}, 200)
	}
	call(1, "GET", "10/players/2", nil, 404)
	call(2, "GET", "10/profiles/3", nil, 404)
	call(1, "GET", "20/profile", nil, 404)
	call(1, "GET", "10/players/search?q=Alice", nil, 200)
	call(1, "POST", "10/friends/requests", gin.H{"userId": 2}, 200)
	call(1, "POST", "10/friends/requests/respond", gin.H{"userId": 1, "accept": true}, 404)
	call(2, "POST", "10/friends/requests/batch", gin.H{"userIds": []int{1}, "accept": true}, 200)
	list := call(1, "GET", "10/friends?sort=level", nil, 200)["players"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["level"] != float64(2) {
		t.Fatal(list)
	}
	call(1, "GET", "10/profiles/2", nil, 200)
	b := gin.H{"targetUserId": 2, "type": "water", "requestId": "abc", "data": gin.H{"land": 1}}
	call(3, "POST", "10/interactions", b, 404)
	item := call(1, "POST", "10/interactions", b, 200)
	call(1, "POST", "10/interactions", b, 409)
	status := call(1, "GET", "10/interactions/status?type=water&targetUserId=2", nil, 200)
	if status["count"] != float64(1) {
		t.Fatal(status)
	}
	for _, u := range []int{3, 2, 2} {
		ack := call(u, "POST", "10/interactions/ack", gin.H{"ids": []any{item["id"]}}, 200)
		if u == 3 && ack["processed"] != float64(0) {
			t.Fatal(ack)
		}
	}
	if len(call(2, "GET", "10/interactions/inbox", nil, 200)["items"].([]any)) != 0 {
		t.Fatal("not acknowledged")
	}
	call(2, "POST", "10/interactions", gin.H{"targetUserId": 1, "type": "visit", "requestId": "v"}, 200)
	if len(call(1, "GET", "10/visitors", nil, 200)["items"].([]any)) != 1 {
		t.Fatal("missing visit")
	}
	call(1, "POST", "10/daily/checkin", nil, 200)
	call(1, "POST", "10/daily/checkin", nil, 409)
	call(1, "POST", "20/daily/checkin", nil, 200)
	call(1, "POST", "10/daily/increment", gin.H{"key": "water"}, 200)
	call(1, "DELETE", "10/friends/2", nil, 200)
	call(1, "GET", "10/profiles/2", nil, 404)
}
