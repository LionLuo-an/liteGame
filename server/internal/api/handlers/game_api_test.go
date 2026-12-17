package handlers

import (
	"encoding/json"
	"strings"
	"testing"
)

func mustGameData(t *testing.T, body map[string]interface{}) map[string]interface{} {
	t.Helper()
	d, ok := body["data"].(map[string]interface{})
	if !ok {
		t.Fatalf("missing data object in response: %#v", body)
	}
	return d
}

func TestGameScoreBestOnlyAndRankIsolation(t *testing.T) {
	router := setupGameTestEnv(t)

	// 首次上报 100
	code, body := gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{
		"mode": "default", "score": 100, "extra": map[string]interface{}{"wave": 3},
	})
	if code != 200 {
		t.Fatalf("submit score: got %d %s", code, body)
	}
	d := mustGameData(t, body)
	if d["best"].(float64) != 100 || d["updated"] != true || d["rank"].(float64) != 1 {
		t.Fatalf("unexpected first submit result: %v", d)
	}

	// 同用户同游戏 2 秒内再报 → 429
	code, body = gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{"score": 200})
	if code != 429 || body["error"] != "RATE_LIMITED" {
		t.Fatalf("expected 429 RATE_LIMITED, got %d %v", code, body)
	}
	resetScoreThrottleForTest()

	// 低分不更新
	code, body = gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{"score": 50})
	if code != 200 {
		t.Fatalf("lower score submit: got %d %s", code, body)
	}
	d = mustGameData(t, body)
	if d["updated"] != false || d["best"].(float64) != 100 {
		t.Fatalf("lower score should not replace best: %v", d)
	}
	resetScoreThrottleForTest()

	// 高分更新
	code, body = gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{
		"score": 300, "extra": map[string]interface{}{"wave": 4},
	})
	if code != 200 {
		t.Fatalf("higher score submit: got %d %s", code, body)
	}
	d = mustGameData(t, body)
	if d["updated"] != true || d["best"].(float64) != 300 {
		t.Fatalf("higher score should update best: %v", d)
	}

	// 用户 2 在 game 10 得 200；同账号在 game 20 得 999
	if code, body = gameTestDo(t, router, 2, "POST", "/api/game/10/score", map[string]interface{}{"score": 200}); code != 200 {
		t.Fatalf("user2 score: %d %s", code, body)
	}
	if code, body = gameTestDo(t, router, 2, "POST", "/api/game/20/score", map[string]interface{}{"score": 999}); code != 200 {
		t.Fatalf("user2 score game20: %d %s", code, body)
	}
	// 用户 3 在 game 10 的 endless 模式得 999
	if code, body = gameTestDo(t, router, 3, "POST", "/api/game/10/score", map[string]interface{}{"mode": "endless", "score": 999}); code != 200 {
		t.Fatalf("user3 endless score: %d %s", code, body)
	}

	// game 10 default：Alice 300, Bob 200
	code, body = gameTestDo(t, router, 1, "GET", "/api/game/10/rank", nil)
	if code != 200 {
		t.Fatalf("get rank: %d %s", code, body)
	}
	d = mustGameData(t, body)
	entries := d["entries"].([]interface{})
	if len(entries) != 2 {
		t.Fatalf("game10 default rank should have 2 entries, got %d", len(entries))
	}
	first := entries[0].(map[string]interface{})
	second := entries[1].(map[string]interface{})
	if first["nickname"] != "Alice" || first["score"].(float64) != 300 || first["rank"].(float64) != 1 {
		t.Fatalf("unexpected first entry: %v", first)
	}
	if second["nickname"] != "Bob" || second["userId"].(float64) != 2 || second["score"].(float64) != 200 {
		t.Fatalf("unexpected second entry: %v", second)
	}
	me := d["me"].(map[string]interface{})
	if me["rank"].(float64) != 1 || me["score"].(float64) != 300 {
		t.Fatalf("unexpected me: %v", me)
	}
	if extra := first["extra"].(map[string]interface{}); extra["wave"].(float64) != 4 {
		t.Fatalf("extra not returned: %v", first["extra"])
	}

	// game 20 default 只有 Bob 999
	code, body = gameTestDo(t, router, 2, "GET", "/api/game/20/rank", nil)
	d = mustGameData(t, body)
	entries = d["entries"].([]interface{})
	if code != 200 || len(entries) != 1 || entries[0].(map[string]interface{})["score"].(float64) != 999 {
		t.Fatalf("game20 rank not isolated: %d %v", code, d)
	}

	// game 10 endless 只有 Carol 999，空昵称回退 username
	code, body = gameTestDo(t, router, 3, "GET", "/api/game/10/rank?mode=endless", nil)
	d = mustGameData(t, body)
	entries = d["entries"].([]interface{})
	if code != 200 || len(entries) != 1 {
		t.Fatalf("endless mode rank wrong: %d %v", code, d)
	}
	if entries[0].(map[string]interface{})["nickname"] != "carol" {
		t.Fatalf("nickname fallback failed: %v", entries[0])
	}

	// 异常参数
	if code, _ = gameTestDo(t, router, 1, "POST", "/api/game/999/score", map[string]interface{}{"score": 1}); code != 404 {
		t.Fatalf("unknown game should 404, got %d", code)
	}
	if code, _ = gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{"mode": "BAD MODE", "score": 1}); code != 400 {
		t.Fatalf("invalid mode should 400, got %d", code)
	}
	if code, body = gameTestDo(t, router, 1, "POST", "/api/game/10/score", map[string]interface{}{"score": 1e20}); code != 400 || body["error"] != "SCORE_OUT_OF_RANGE" {
		t.Fatalf("out-of-range score should 400, got %d %v", code, body)
	}
	if code, _ = gameTestDo(t, router, 1, "GET", "/api/game/999/rank", nil); code != 404 {
		t.Fatalf("unknown game rank should 404, got %d", code)
	}
}

func TestGameSaveLifecycleAndIsolation(t *testing.T) {
	router := setupGameTestEnv(t)

	// 空存档
	code, body := gameTestDo(t, router, 1, "GET", "/api/game/10/save", nil)
	if code != 200 {
		t.Fatalf("get empty save: %d %v", code, body)
	}
	d := mustGameData(t, body)
	if d["revision"].(float64) != 0 || d["data"] != nil {
		t.Fatalf("empty save should be revision 0 / null data, got %v", d)
	}

	// 创建 rev1
	code, body = gameTestDo(t, router, 1, "PUT", "/api/game/10/save", map[string]interface{}{
		"slot": "default", "data": map[string]interface{}{"level": 5}, "baseRevision": 0, "schemaVersion": 1,
	})
	if code != 200 {
		t.Fatalf("create save: %d %v", code, body)
	}
	d = mustGameData(t, body)
	if d["revision"].(float64) != 1 {
		t.Fatalf("expected revision 1, got %v", d)
	}

	// 读回
	code, body = gameTestDo(t, router, 1, "GET", "/api/game/10/save", nil)
	d = mustGameData(t, body)
	raw, _ := json.Marshal(d["data"])
	if code != 200 || d["revision"].(float64) != 1 || !strings.Contains(string(raw), `"level":5`) {
		t.Fatalf("read back save failed: %d %s", code, raw)
	}

	// 过期 baseRevision → 409 并返回当前 revision
	code, body = gameTestDo(t, router, 1, "PUT", "/api/game/10/save", map[string]interface{}{
		"data": map[string]interface{}{"level": 6}, "baseRevision": 0,
	})
	if code != 409 || body["error"] != "SAVE_CONFLICT" {
		t.Fatalf("stale baseRevision should 409 SAVE_CONFLICT, got %d %v", code, body)
	}
	if rev := body["data"].(map[string]interface{})["revision"].(float64); rev != 1 {
		t.Fatalf("conflict should carry current revision 1, got %v", rev)
	}

	// 正确 baseRevision 更新 rev2
	code, body = gameTestDo(t, router, 1, "PUT", "/api/game/10/save", map[string]interface{}{
		"data": map[string]interface{}{"level": 7}, "baseRevision": 1,
	})
	if code != 200 || mustGameData(t, body)["revision"].(float64) != 2 {
		t.Fatalf("update save failed: %d %v", code, body)
	}

	// 隔离：其他用户 / 其他游戏 / 其他槽
	for _, tc := range []struct {
		name   string
		userID int
		path   string
	}{
		{"other user", 2, "/api/game/10/save"},
		{"other game", 1, "/api/game/20/save"},
		{"other slot", 1, "/api/game/10/save?slot=manual"},
	} {
		code, body = gameTestDo(t, router, tc.userID, "GET", tc.path, nil)
		if code != 200 || mustGameData(t, body)["revision"].(float64) != 0 {
			t.Fatalf("%s should be isolated (rev 0), got %d %v", tc.name, code, body)
		}
	}

	// 无存档但 baseRevision 非 0 → 409（当前 rev 0）
	code, body = gameTestDo(t, router, 2, "PUT", "/api/game/10/save", map[string]interface{}{
		"data": map[string]interface{}{"x": 1}, "baseRevision": 5,
	})
	if code != 409 || body["data"].(map[string]interface{})["revision"].(float64) != 0 {
		t.Fatalf("nonzero base on missing save should 409 with rev 0, got %d %v", code, body)
	}

	// 超 1MB → 413 SAVE_TOO_LARGE
	big := map[string]interface{}{"blob": strings.Repeat("a", 1<<20)}
	code, body = gameTestDo(t, router, 1, "PUT", "/api/game/10/save", map[string]interface{}{
		"data": big, "baseRevision": 2,
	})
	if code != 413 || body["error"] != "SAVE_TOO_LARGE" {
		t.Fatalf("oversize save should 413, got %d %v", code, body)
	}

	// 缺少 data → 400
	code, _ = gameTestDo(t, router, 1, "PUT", "/api/game/10/save", map[string]interface{}{"baseRevision": 2})
	if code != 400 {
		t.Fatalf("missing data should 400, got %d", code)
	}

	// 未知游戏 → 404
	code, _ = gameTestDo(t, router, 1, "GET", "/api/game/999/save", nil)
	if code != 404 {
		t.Fatalf("unknown game save should 404, got %d", code)
	}
}
