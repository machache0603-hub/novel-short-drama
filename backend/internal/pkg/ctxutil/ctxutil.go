// Package ctxutil 提供 context 键值的类型安全存取。
package ctxutil

import "context"

// SessionCookieName 是浏览器会话使用的 HttpOnly Cookie 名称。
// 放在通用 context 包中，避免 user handler 与鉴权中间件互相依赖。
const SessionCookieName = "qzt_session"
const AdminSessionCookieName = "__Host-qzt_admin_session"

// LegacyAdminSessionCookieName is read-only compatibility for the next release
// cycle. Remove the fallback after administrators have migrated their sessions.
const LegacyAdminSessionCookieName = "qzt_admin_session"

type ctxKey int

const (
	requestIDKey ctxKey = iota
	currentUserKey
	authTokenKey
	readOnlyKey
	viewActorKey
)

// WithRequestID 将请求 id 写入 context。
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey, id)
}

// WithReadOnly marks a request as an administrator's read-only view of a user.
// Services may use this marker to skip migrations or other persistence that a
// normal GET is allowed to perform.
func WithReadOnly(ctx context.Context, value bool) context.Context {
	return context.WithValue(ctx, readOnlyKey, value)
}

func IsReadOnly(ctx context.Context) bool {
	v, _ := ctx.Value(readOnlyKey).(bool)
	return v
}

// WithViewActor 仅由已验证的管理员代看入口设置，不接受客户端声明的身份。
func WithViewActor(ctx context.Context, actor User) context.Context {
	return context.WithValue(ctx, viewActorKey, actor)
}
func ViewActor(ctx context.Context) (User, bool) {
	actor, ok := ctx.Value(viewActorKey).(User)
	return actor, ok && actor.ID > 0 && actor.Role == "admin"
}

// RequestID 从 context 读取请求 id,不存在时返回空串。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey).(string)
	return id
}

// User 当前登录用户,由鉴权中间件写入 context;业务代码不许自行解析请求头。
type User struct {
	ID   int64
	Name string
	Role string // "user" | "admin"
}

// WithCurrentUser 将当前登录用户写入 context。
func WithCurrentUser(ctx context.Context, u User) context.Context {
	return context.WithValue(ctx, currentUserKey, u)
}

// CurrentUser 读取当前登录用户;未登录时 ok 为 false。
func CurrentUser(ctx context.Context) (User, bool) {
	u, ok := ctx.Value(currentUserKey).(User)
	return u, ok
}

// WithAuthToken 将本次请求携带的原始会话令牌写入 context(登出时需要)。
func WithAuthToken(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, authTokenKey, token)
}

// AuthToken 读取本次请求的会话令牌,未携带时返回空串。
func AuthToken(ctx context.Context) string {
	t, _ := ctx.Value(authTokenKey).(string)
	return t
}
