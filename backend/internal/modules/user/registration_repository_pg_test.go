package user

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"backend/internal/config"
	"backend/internal/database"
)

// 显式提供 DATABASE_URL 且已应用迁移时执行；所有写入均在事务中回滚。
func TestPGRegistrationSettingsRollback(t *testing.T) {
	cfg := config.Load()
	if cfg.DatabaseURL == "" {
		t.Skip("未配置测试数据库连接")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	repo := newPGRepository(pool)
	before, err := repo.RegistrationSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	rollback := errors.New("测试主动回滚")
	err = database.NewTxManager(pool).WithTx(ctx, func(txCtx context.Context) error {
		saved, err := repo.SaveRegistrationSettings(txCtx, true, "test-invite-hash")
		if err != nil {
			return err
		}
		if !saved.InviteEnabled || saved.InviteHash != "test-invite-hash" {
			return fmt.Errorf("保存邀请码失败")
		}
		// 新建仓库实例从数据库读取，验证不依赖进程内缓存。
		loaded, err := newPGRepository(pool).RegistrationSettings(txCtx)
		if err != nil {
			return err
		}
		if loaded != saved {
			return fmt.Errorf("数据库配置读取不一致")
		}
		disabled, err := repo.SaveRegistrationSettings(txCtx, false, "")
		if err != nil {
			return err
		}
		if disabled.InviteEnabled || disabled.InviteHash != saved.InviteHash {
			return fmt.Errorf("关闭开关丢失邀请码")
		}
		replaced, err := repo.SaveRegistrationSettings(txCtx, true, "replacement-invite-hash")
		if err != nil {
			return err
		}
		if !replaced.InviteEnabled || replaced.InviteHash != "replacement-invite-hash" {
			return fmt.Errorf("更换邀请码失败")
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatalf("PostgreSQL 设置验证: %v", err)
	}
	after, err := repo.RegistrationSettings(ctx)
	if err != nil || after != before {
		t.Fatalf("测试必须完整回滚: %v", err)
	}
}
