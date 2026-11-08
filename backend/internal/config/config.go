// Package config 启动时一次性解析环境变量为 Config 结构体;
// 业务代码禁止直接读 os.Getenv,只有本包可以。
//
// 环境配置统一放在仓库根目录的唯一 .env 文件中(见根目录 CLAUDE.md「环境配置」),
// Load 会自动加载它;已设置的系统环境变量始终优先于 .env 文件。
package config

import (
	"backend/internal/pkg/objectstore"
	"os"
	"sort"
	"strconv"
	"strings"
)

// PlatformAI 一家平台 AI 服务商(OpenAI 兼容接口)。
type PlatformAI struct {
	Name   string   // 展示名(来自 AI_PROVIDER_<名字>;单服务商写法为「平台」)
	Base   string   // 接口地址
	Key    string   // API Key,为空时该服务商的模型走内置模拟
	Models []string // 模型 id 列表
	Legacy bool     // 单服务商写法(AI_API_BASE/KEY/MODELS),模型引用沿用旧格式
}

// PlatformVideo 一家平台视频生成服务商。
type PlatformVideo struct {
	Name     string   // 展示名(来自 VIDEO_PROVIDER_<名字>)
	Protocol string   // 厂商协议标识(driver),如 mock;接入新厂商后扩展
	Base     string   // 接口地址
	Key      string   // API Key,真实视频驱动缺少密钥时拒绝生成
	Models   []string // 模型 id 列表
}

// Config 全部运行时配置。
type Config struct {
	AIMaxOutputTokens           int
	TrustedProxyCIDRs           []string
	AdminOrigin                 string
	PublicOrigin                string
	BrowserHostSocket           string
	BrowserHostOrigin           string
	BrowserHostData             string
	BindHost                    string // HTTP 监听地址；空值监听所有网卡
	WorkflowUserConcurrency     int
	WorkflowProviderConcurrency int
	Port                        string   // HTTP 监听端口,环境变量 PORT,默认 8080
	CORSOrigins                 []string // 允许携带 Cookie 跨域访问 API 的来源白名单
	CookieSecure                bool     // 会话 Cookie 是否只允许 HTTPS 传输
	AllowDevCode                bool     // 是否允许模拟验证码写日志并随响应返回
	AdminEmail                  string   // 首次启动时创建管理员所用邮箱
	AdminPassword               string   // 首次启动时创建管理员所用密码；已有管理员时忽略
	WorkspaceRoot               string   // 服务器工作区根目录,环境变量 WORKSPACE_ROOT,默认 ./workspace
	WorkflowData                string   // 工作流数据目录,环境变量 WORKFLOW_DATA,默认 ./workflow-data
	AssetData                   string   // asset 模块文件系统回落目录,环境变量 ASSET_DATA,默认 ./asset-data
	AssetStorage                string   // local（原文件/数据库）或 oss（私有内网对象存储）
	OSS                         objectstore.Config
	UserData                    string          // user 模块文件系统回落目录,环境变量 USER_DATA,默认 ./user-data
	PresetData                  string          // preset 模块(锦囊)文件系统回落目录,环境变量 PRESET_DATA,默认 ./preset-data
	DatabaseURL                 string          // PostgreSQL 连接串,环境变量 DATABASE_URL;为空时回落到 JSON 文件持久化
	AIPlatforms                 []PlatformAI    // 平台 AI 服务商列表(多服务商 AI_PROVIDER_* + 单服务商 AI_API_*)
	VideoPlatforms              []PlatformVideo // 平台视频生成服务商列表(VIDEO_PROVIDER_*)
	VideoDNSOverHTTPS           string          // 视频出站的 DNS JSON HTTPS 解析端点；空值使用系统 DNS
	SMTP                        SMTPConfig      // 邮件发信(SMTP_*);SMTP_USER/SMTP_PASS 留空时邮箱验证码走模拟
	Remote                      RemoteConfig    // 远程 SSH 的出站与主机指纹安全配置
}

// SMTPConfig 邮件发信配置(验证码邮件)。
type SMTPConfig struct {
	Host     string // SMTP 服务器,环境变量 SMTP_HOST
	Port     string // 端口,环境变量 SMTP_PORT,默认 465(隐式 TLS)
	User     string // 发件邮箱账号,环境变量 SMTP_USER
	Pass     string // SMTP 授权码,环境变量 SMTP_PASS
	FromName string // 发件人显示名,环境变量 SMTP_FROM,默认「漫剧造梦场」
}

// RemoteConfig 远程 SSH 安全配置。
type RemoteConfig struct {
	KnownHosts      string // known_hosts 文件路径；默认空，安全模式下必须配置
	AllowPrivate    bool   // 是否允许连接内网、环回与链路本地地址
	InsecureHostKey bool   // 仅本地开发可用：跳过 SSH 主机指纹校验
}

// Enabled SMTP 是否已配置(账号与授权码齐全)。
func (s SMTPConfig) Enabled() bool { return s.Host != "" && s.User != "" && s.Pass != "" }

// Load 先加载根目录 .env(若存在),再解析环境变量,缺省时使用默认值。
func Load() Config {
	// 从 backend/ 启动时根目录是 ../;从仓库根启动时是 ./
	loadDotEnv(".env", "../.env")
	return Config{
		AIMaxOutputTokens:           boundedInt("AI_MAX_OUTPUT_TOKENS", 8192, 1, 65536),
		TrustedProxyCIDRs:           strings.Split(getenv("TRUSTED_PROXY_CIDRS", ""), ","),
		AdminOrigin:                 strings.TrimRight(strings.TrimSpace(getenv("ADMIN_ORIGIN", "")), "/"),
		PublicOrigin:                strings.TrimRight(strings.TrimSpace(getenv("PUBLIC_ORIGIN", "http://localhost:5173")), "/"),
		BrowserHostSocket:           strings.TrimSpace(getenv("BROWSER_HOST_SOCKET", "")),
		BrowserHostOrigin:           strings.TrimRight(strings.TrimSpace(getenv("BROWSER_HOST_ORIGIN", "")), "/"),
		BrowserHostData:             getenv("BROWSER_HOST_DATA", "./browser-host-data"),
		BindHost:                    getenv("BIND_HOST", ""),
		WorkflowUserConcurrency:     boundedInt("WORKFLOW_USER_CONCURRENCY", 8, 1, 64),
		WorkflowProviderConcurrency: boundedInt("WORKFLOW_PROVIDER_CONCURRENCY", 4, 1, 64),
		Port:                        getenv("PORT", "8080"),
		CORSOrigins:                 splitTrim(getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:5174")),
		CookieSecure:                getbool("SESSION_COOKIE_SECURE", false),
		AllowDevCode:                getbool("ALLOW_DEV_CODE", false),
		AdminEmail:                  getenv("ADMIN_INIT_EMAIL", "admin@qiongzhitang.local"),
		AdminPassword:               getenv("ADMIN_INIT_PASSWORD", ""),
		WorkspaceRoot:               getenv("WORKSPACE_ROOT", "./workspace"),
		WorkflowData:                getenv("WORKFLOW_DATA", "./workflow-data"),
		AssetData:                   getenv("ASSET_DATA", "./asset-data"),
		AssetStorage:                strings.ToLower(strings.TrimSpace(getenv("ASSET_STORAGE", "local"))),
		OSS: objectstore.Config{
			Bucket:          strings.TrimSpace(getenv("OSS_BUCKET", "")),
			Region:          strings.TrimSpace(getenv("OSS_REGION", "")),
			Endpoint:        normalizeOSSEndpoint(getenv("OSS_ENDPOINT", "")),
			Prefix:          strings.Trim(strings.TrimSpace(getenv("OSS_PREFIX", "aivideo")), "/"),
			AccessKeyID:     strings.TrimSpace(getenv("OSS_ACCESS_KEY_ID", "")),
			AccessKeySecret: strings.TrimSpace(getenv("OSS_ACCESS_KEY_SECRET", "")),
			SessionToken:    strings.TrimSpace(getenv("OSS_SESSION_TOKEN", "")),
		},
		UserData:          getenv("USER_DATA", "./user-data"),
		PresetData:        getenv("PRESET_DATA", "./preset-data"),
		DatabaseURL:       getenv("DATABASE_URL", ""),
		AIPlatforms:       loadAIPlatforms(),
		VideoPlatforms:    loadVideoPlatforms(),
		VideoDNSOverHTTPS: strings.TrimSpace(getenv("VIDEO_DNS_OVER_HTTPS", "")),
		SMTP: SMTPConfig{
			Host:     getenv("SMTP_HOST", ""),
			Port:     getenv("SMTP_PORT", "465"),
			User:     getenv("SMTP_USER", ""),
			Pass:     getenv("SMTP_PASS", ""),
			FromName: getenv("SMTP_FROM", "漫剧造梦场"),
		},
		Remote: RemoteConfig{
			KnownHosts:      getenv("REMOTE_KNOWN_HOSTS", ""),
			AllowPrivate:    getbool("REMOTE_ALLOW_PRIVATE", false),
			InsecureHostKey: getbool("REMOTE_INSECURE_HOST_KEY", false),
		},
	}
}

func normalizeOSSEndpoint(value string) string {
	value = strings.TrimRight(strings.TrimSpace(value), "/")
	if value != "" && !strings.Contains(value, "://") {
		value = "https://" + value
	}
	return value
}

func boundedInt(key string, fallback, min, max int) int {
	v, err := strconv.Atoi(os.Getenv(key))
	if err != nil || v < min || v > max {
		return fallback
	}
	return v
}

// loadAIPlatforms 汇总平台 AI 服务商:
//   - 多服务商:AI_PROVIDER_<名字>=接口地址|密钥|模型1,模型2(密钥可留空)
//   - 单服务商:AI_API_BASE + AI_API_KEY + AI_MODELS(兼容旧的 AI_MODEL);
//     已配置多服务商且单服务商没填 Key 时,跳过单服务商,避免下拉里出现无用条目。
func loadAIPlatforms() []PlatformAI {
	var providers []PlatformAI
	for _, kv := range os.Environ() {
		k, v, ok := strings.Cut(kv, "=")
		if !ok || !strings.HasPrefix(k, "AI_PROVIDER_") {
			continue
		}
		name := strings.TrimPrefix(k, "AI_PROVIDER_")
		parts := strings.SplitN(v, "|", 3)
		if name == "" || len(parts) != 3 {
			continue
		}
		base, key, models := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]), splitTrim(parts[2])
		if base == "" || len(models) == 0 {
			continue
		}
		providers = append(providers, PlatformAI{Name: name, Base: base, Key: key, Models: models})
	}
	sort.Slice(providers, func(i, j int) bool { return providers[i].Name < providers[j].Name })

	modelsEnv := getenv("AI_MODELS", "")
	if modelsEnv == "" {
		modelsEnv = getenv("AI_MODEL", "deepseek-chat")
	}
	legacy := PlatformAI{
		Name:   "平台",
		Base:   getenv("AI_API_BASE", "https://api.deepseek.com/v1"),
		Key:    getenv("AI_API_KEY", ""),
		Models: splitTrim(modelsEnv),
		Legacy: true,
	}
	if legacy.Base != "" && len(legacy.Models) > 0 && (len(providers) == 0 || legacy.Key != "") {
		providers = append([]PlatformAI{legacy}, providers...)
	}
	return providers
}

// loadVideoPlatforms 汇总平台视频生成服务商:
// VIDEO_PROVIDER_<名字>=协议|接口地址|密钥|模型1,模型2(mock 无需密钥，真实驱动必须配置)。
// 协议是厂商 driver 标识(当前支持 mock、autodl-minimax-h3)，
// 由 workflow 模块按协议选择请求实现，未识别的协议明确报错。
func loadVideoPlatforms() []PlatformVideo {
	var providers []PlatformVideo
	for _, kv := range os.Environ() {
		k, v, ok := strings.Cut(kv, "=")
		if !ok || !strings.HasPrefix(k, "VIDEO_PROVIDER_") {
			continue
		}
		name := strings.TrimPrefix(k, "VIDEO_PROVIDER_")
		parts := strings.SplitN(v, "|", 4)
		if name == "" || len(parts) != 4 {
			continue
		}
		protocol, base, key, models := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]), strings.TrimSpace(parts[2]), splitTrim(parts[3])
		if protocol == "" || len(models) == 0 {
			continue
		}
		providers = append(providers, PlatformVideo{Name: name, Protocol: protocol, Base: base, Key: key, Models: models})
	}
	sort.Slice(providers, func(i, j int) bool { return providers[i].Name < providers[j].Name })
	return providers
}

func splitTrim(s string) []string {
	var out []string
	for _, part := range strings.Split(s, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func getenv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func getbool(key string, def bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return def
	}
}

// loadDotEnv 依次尝试给定路径,加载第一个存在的 .env 文件。
// 只填充尚未设置的变量:真实环境变量优先于文件内容。
// 支持 KEY=VALUE、# 注释与空行,VALUE 两侧的引号会被去掉。
func loadDotEnv(paths ...string) {
	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			key, value, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			key = strings.TrimSpace(key)
			value = strings.Trim(strings.TrimSpace(value), `"'`)
			if key == "" || os.Getenv(key) != "" {
				continue
			}
			_ = os.Setenv(key, value)
		}
		return
	}
}
