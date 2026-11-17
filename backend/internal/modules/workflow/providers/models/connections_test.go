package models

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"

	"github.com/jackc/pgx/v5/pgxpool"
)

func settingsOf(family, protocol, gateway string) *domain.TextModelSettings {
	return &domain.TextModelSettings{Family: family, Protocol: protocol, Gateway: gateway}
}

// 一个连接（同一地址与 Key）下可配置多个系列与型号；Key 只返回打码值，编辑留空沿用；
// 只能加入或调用本人的连接；配置不合法时拒绝保存。
func TestUserConnectionsOwnershipKeysAndSettings(t *testing.T) {
	r, err := NewRegistry(NewFileUserModelStore(t.TempDir()), nil)
	if err != nil {
		t.Fatal(err)
	}
	const owner, other = int64(7), int64(8)
	first, err := r.Create(domain.UserModelReq{Name: "中转 · gpt-6-astra", Base: "https://relay.example.com/v1", Model: "gpt-6-astra", Key: "sk-secret-123456", ConnectionName: "我的中转", Settings: settingsOf("openai", "responses", "newapi")}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if first.KeyMasked == "" || strings.Contains(first.KeyMasked, "secret-123") || first.ConnectionID == "" || first.Settings.Protocol != "responses" {
		t.Fatalf("%+v", first)
	}
	// 同一连接加入 Claude 型号：经中转的 Chat Completions，Key 留空沿用连接的 Key。
	second, err := r.Create(domain.UserModelReq{Name: "中转 · claude-opus-5-5", Base: "https://relay.example.com/v1", Model: "claude-opus-5-5", ConnectionID: first.ConnectionID, Settings: settingsOf("anthropic", "chat_completions", "newapi")}, owner)
	if err != nil || second.ConnectionID != first.ConnectionID || second.KeyMasked != first.KeyMasked {
		t.Fatal(second, err)
	}
	if _, err = r.Create(domain.UserModelReq{Name: "x", Base: "https://relay.example.com/v1", Model: "m", ConnectionID: first.ConnectionID}, other); !errors.Is(err, domain.ErrModelNotFound) {
		t.Fatal("joined another user's connection", err)
	}
	if _, err = r.Create(domain.UserModelReq{Name: "x", Base: "https://relay.example.com/v1", Model: "m", Settings: settingsOf("openai", "smtp", "")}, owner); !errors.Is(err, domain.ErrInvalidModel) {
		t.Fatal("invalid protocol accepted", err)
	}
	// 更换 Key 与地址：同一连接的其他型号同步，系列与协议保持各自设置。
	updated, err := r.Update(first.ID, domain.UserModelReq{Name: first.Name, Base: "https://relay2.example.com/v1", Model: first.Model, Key: "sk-rotated-999999", Settings: settingsOf("openai", "responses", "sub2api")}, owner)
	if err != nil || updated.KeyMasked == first.KeyMasked {
		t.Fatal(updated, err)
	}
	for _, m := range r.List(owner) {
		if m.ID == second.ID && (m.Base != "https://relay2.example.com/v1" || m.KeyMasked != updated.KeyMasked || m.Settings.Gateway != "sub2api" || m.Settings.Protocol != "chat_completions" || m.Settings.Family != "anthropic") {
			t.Fatalf("connection fields not synced: %+v %+v", m, m.Settings)
		}
	}
	if len(r.List(other)) != 0 {
		t.Fatal("another user sees my models")
	}
	if _, err = r.Update(first.ID, domain.UserModelReq{Name: "x", Base: "https://relay.example.com/v1", Model: "m"}, other); !errors.Is(err, domain.ErrModelNotFound) {
		t.Fatal("updated another user's model", err)
	}
	// 解析为按配置协议调用、逐次校验公网地址的执行器；他人引用不可用。
	p, ok := r.Resolve("user:"+second.ID, owner).(*ai.EndpointProvider)
	if !ok || p.Protocol() != ai.ProtocolChatCompletions || p.Family() != ai.FamilyAnthropic || !p.Endpoint().Public {
		t.Fatalf("%T", r.Resolve("user:"+second.ID, owner))
	}
	if _, ok = r.Resolve("user:"+second.ID, other).(UnavailableModelProvider); !ok {
		t.Fatal("cross-user resolve")
	}
	// 旧记录（无连接与配置字段）保持原有调用方式。
	r.Users = append(r.Users, UserModel{ID: "legacy", OwnerID: owner, Name: "旧模型", Base: "https://api.deepseek.com/v1", Model: "deepseek-chat", Key: "k"})
	legacy := r.Resolve("user:legacy", owner).(*ai.EndpointProvider)
	if legacy.Protocol() != ai.ProtocolChatCompletions || legacy.Family() != ai.FamilyGeneric {
		t.Fatal("legacy behaviour changed")
	}
	if err = r.Delete(second.ID, other); !errors.Is(err, domain.ErrModelNotFound) {
		t.Fatal(err)
	}
}

// PostgreSQL 存储：0043 迁移新增的连接与配置列可读写；未设置时为默认值。需要隔离的 PostgreSQL。
func TestPGUserModelStoreKeepsConnectionAndSettings(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("isolated PostgreSQL test requires TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(base.Close)
	schema := fmt.Sprintf("user_models_test_%d", time.Now().UnixNano())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE") })
	cfg, _ := pgxpool.ParseConfig(url)
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err = pool.Exec(ctx, `CREATE TABLE user_models (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id BIGINT NOT NULL, model_id TEXT NOT NULL, name TEXT NOT NULL, base TEXT NOT NULL, model TEXT NOT NULL, api_key TEXT NOT NULL DEFAULT '')`); err != nil {
		t.Fatal(err)
	}
	up, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "..", "migrations", "0043_user_model_settings.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(up)); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO user_models (user_id, model_id, name, base, model, api_key) VALUES (5, 'old', '旧', 'https://a.example.com', 'm', 'k')`); err != nil {
		t.Fatal("old backend insert without new columns", err)
	}
	store := NewPGUserModelStore(pool)
	tools := false
	users, err := store.Load()
	if err != nil || len(users) != 1 || users[0].ConnectionID != "" || users[0].Settings.Protocol != "" {
		t.Fatal(users, err)
	}
	users = append(users, UserModel{ID: "new", OwnerID: 5, Name: "新", Base: "https://b.example.com/v1", Model: "claude-opus-5-5", Key: "k2", ConnectionID: "c_1", ConnectionName: "中转", Settings: ai.Settings{Family: ai.FamilyAnthropic, Protocol: ai.ProtocolMessages, Gateway: ai.GatewaySub2API, Tools: &tools, Effort: "high"}})
	if err = store.Save(5, users); err != nil {
		t.Fatal(err)
	}
	again, err := store.Load()
	if err != nil || len(again) != 2 {
		t.Fatal(again, err)
	}
	got := again[1]
	if got.ConnectionID != "c_1" || got.ConnectionName != "中转" || got.Settings.Gateway != ai.GatewaySub2API || got.Settings.Tools == nil || *got.Settings.Tools || got.Settings.Effort != "high" {
		t.Fatalf("%+v", got)
	}
	down, _ := os.ReadFile(filepath.Join("..", "..", "..", "..", "..", "migrations", "0043_user_model_settings.down.sql"))
	if _, err = pool.Exec(ctx, string(down)); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM user_models`).Scan(&count); err != nil || count != 2 {
		t.Fatal("down migration must keep rows", count, err)
	}
}
