// 管理后台信息架构：分组、页面、子页与 hash 地址。旧地址统一在这里映射到新地址，
// 由 useAdminRoute 用 replaceState 改写，保证刷新、直接打开、前进后退和重新登录都回到目标页面。

export type NavGroupId = 'overview' | 'operations' | 'models' | 'doubao' | 'system'

export type PageId =
  | 'overview' | 'finance'
  | 'users' | 'wallet' | 'usage-records' | 'announcements'
  | 'providers' | 'billing' | 'model-routes' | 'video-api'
  | 'doubao-accounts'
  | 'settings' | 'system-monitor' | 'audit-logs' | 'admin-roles'

export type ProviderTab = 'text' | 'image' | 'video'
export type SettingsTab = 'concurrency' | 'example' | 'mail' | 'registration' | 'agent'

export type IconName =
  | 'overview' | 'finance' | 'users' | 'wallet' | 'usage' | 'announcements' | 'providers' | 'routes'
  | 'openapi' | 'doubao' | 'settings' | 'monitor' | 'audit' | 'roles'

export interface TabDef { id: string; label: string; keywords?: string[] }

export interface PageDef {
  id: PageId
  group: NavGroupId
  label: string
  description: string
  icon: IconName
  permission: string
  tabs?: TabDef[]
  // 未指定子页时打开的子页，缺省为第一个。
  defaultTab?: string
  // 契约已定义、后端尚未实现的页面：侧栏显示「预览」角标。
  preview?: boolean
  keywords: string[]
}

export const navGroups: { id: NavGroupId; label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'operations', label: '用户与运营' },
  { id: 'models', label: '模型与渠道' },
  { id: 'doubao', label: '豆包渠道' },
  { id: 'system', label: '系统' },
]

export const providerTabs: TabDef[] = [
  { id: 'text', label: '文本服务商', keywords: ['DeepSeek', '文本模型'] },
  { id: 'image', label: '图片服务商', keywords: ['GPT Image', 'Gemini', '参考图'] },
  { id: 'video', label: '视频服务商', keywords: ['Seedance', '喵呜', '易红'] },
]

export const settingsTabs: TabDef[] = [
  { id: 'agent', label: '智能助手', keywords: ['画布智能体', '技能', '对话费用'] },
  { id: 'concurrency', label: '任务并发', keywords: ['并发上限', '服务商并发'] },
  { id: 'example', label: '示例画布', keywords: ['示例快照'] },
  { id: 'mail', label: '邮件服务', keywords: ['SMTP', '验证码邮件'] },
  { id: 'registration', label: '注册说明', keywords: ['邀请码', '邀请关系'] },
]

export const roleTabs: TabDef[] = [
  { id: 'roles', label: '角色与权限', keywords: ['权限点', 'RBAC'] },
  { id: 'members', label: '管理员', keywords: ['分配角色'] },
]

export const pages: PageDef[] = [
  { id: 'overview', group: 'overview', label: '数据概览', icon: 'overview', permission: 'overview.view',
    description: '用户规模、今日请求、渠道与服务器状态一览。', keywords: ['首页', '统计', 'dashboard'] },
  { id: 'finance', group: 'overview', label: '收入与消费', icon: 'finance', permission: 'finance.view', preview: true,
    description: '充值、兑换、消费与退款趋势，按模型和用户统计。', keywords: ['收入', '营收', '账单', '退款'] },
  { id: 'users', group: 'operations', label: '用户管理', icon: 'users', permission: 'users.view',
    description: '查询账号、调整并发与余额、停用风险用户或授予管理员权限。', keywords: ['账号', '会员', '并发', '代看'] },
  { id: 'wallet', group: 'operations', label: '余额与兑换码', icon: 'wallet', permission: 'wallet.view',
    description: '创建、筛选、导出和停用余额兑换码。', keywords: ['兑换码', '充值码', '余额'] },
  { id: 'usage-records', group: 'operations', label: '使用记录', icon: 'usage', permission: 'usage.view',
    description: '所有用户的 AI 请求与画布保存校验，含执行日志与费用回执。', keywords: ['请求', '日志', '退款', '失败'] },
  { id: 'announcements', group: 'operations', label: '站内公告', icon: 'announcements', permission: 'announcements.view', preview: true,
    description: '向用户发布顶部横幅、登录弹窗和通知中心消息。', keywords: ['通知', '公告', '横幅'] },
  { id: 'providers', group: 'models', label: '服务商与价格', icon: 'providers', permission: 'providers.view', tabs: providerTabs, defaultTab: 'image',
    description: '文本、图片、视频服务商的接口、型号与本站售价。', keywords: ['账号设置', '模型价格', 'API Key', '服务商'] },
  { id: 'model-routes', group: 'models', label: '模型分组', icon: 'routes', permission: 'routes.view',
    description: '把同型号的服务商组成路由组，发布给用户选择。', keywords: ['管理分组', '路由', '优先级', '故障'] },
  { id: 'billing', group: 'models', label: '计费价格方案', icon: 'wallet', permission: 'providers.view',
    description: '按对外模型发布本站售价，分别配置渠道成本与可靠计量。', keywords: ['定价', '草稿', '发布', '计费', '采购成本'] },
  { id: 'video-api', group: 'models', label: '开放 API', icon: 'openapi', permission: 'openapi.view',
    description: '对外 Seedance 视频接口的模型映射与 API 密钥。', keywords: ['密钥', 'OpenAPI', 'Seedance'] },
  { id: 'doubao-accounts', group: 'doubao', label: '豆包账号池', icon: 'doubao', permission: 'doubao.view',
    description: '网站号池的服务器账号、Cookie、远程登录与收费设置。', keywords: ['豆包账号管理', 'Cookie', 'DB1', '号池'] },
  { id: 'settings', group: 'system', label: '系统设置', icon: 'settings', permission: 'settings.view', tabs: settingsTabs, defaultTab: 'concurrency',
    description: '智能助手、任务并发、示例画布、邮件服务与注册说明。', keywords: ['配置'] },
  { id: 'system-monitor', group: 'system', label: '系统监控', icon: 'monitor', permission: 'monitor.view',
    description: '服务器 CPU、内存、磁盘与后端进程状态。', keywords: ['CPU', '内存', '磁盘'] },
  { id: 'audit-logs', group: 'system', label: '操作审计', icon: 'audit', permission: 'audit.view', preview: true,
    description: '管理员在后台的每一次写操作记录。', keywords: ['审计', '操作日志'] },
  { id: 'admin-roles', group: 'system', label: '管理员与权限', icon: 'roles', permission: 'roles.view', preview: true, tabs: roleTabs,
    description: '自定义角色、动作级权限点与管理员分配。', keywords: ['角色', '权限', 'RBAC'] },
]

export interface AdminRoute {
  page: PageId
  tab: string | null
  // 原样保留的查询串（不含问号），供使用记录等页面读取初始筛选条件。
  query: string
}

export interface ResolvedRoute {
  route: AdminRoute
  canonical: string
  redirect: boolean
}

export function pageDef(id: PageId): PageDef {
  return pages.find(page => page.id === id) ?? pages[0]
}

// 旧「账号设置」入口默认打开图片服务商，新入口保持同样的默认子页。
function defaultTab(def: PageDef): string {
  return def.tabs?.find(item => item.id === def.defaultTab)?.id ?? def.tabs?.[0]?.id ?? ''
}

export function routeHash(page: PageId, tab?: string | null, query?: string): string {
  const def = pageDef(page)
  const target = def.tabs ? (def.tabs.some(item => item.id === tab) ? tab : defaultTab(def)) : null
  return `#/${page}${target ? `/${target}` : ''}${query ? `?${query}` : ''}`
}

// 旧地址映射：返回 [页面, 子页]；未知地址返回 null。
function legacyTarget(page: string, child: string | undefined): [PageId, string | null] | null {
  if (page === 'cookie-management') return ['doubao-accounts', null]
  if (page === 'account-settings') {
    if (child === 'doubao-pool') return ['doubao-accounts', null]
    // 旧「账号设置」未带子页时默认打开图片服务商，保持旧链接看到的内容。
    return ['providers', child === 'text' || child === 'video' || child === 'image' ? child : 'image']
  }
  return null
}

export function resolveHash(hash: string): ResolvedRoute {
  const raw = hash.replace(/^#\/?/, '')
  const queryIndex = raw.indexOf('?')
  const path = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw
  const query = queryIndex >= 0 ? raw.slice(queryIndex + 1) : ''
  const [first = '', child] = path.split('/').filter(Boolean)
  let page: PageId = 'overview'
  let tab: string | null = null
  let keepQuery = true
  const legacy = legacyTarget(first, child)
  const known = pages.find(item => item.id === first)
  if (legacy) {
    [page, tab] = legacy
  } else if (known) {
    page = known.id
    tab = known.tabs ? (known.tabs.find(item => item.id === child)?.id ?? defaultTab(known)) : null
  } else {
    keepQuery = false
  }
  const canonical = routeHash(page, tab, keepQuery ? query : '')
  return { route: { page, tab, query: keepQuery ? query : '' }, canonical, redirect: canonical !== hash }
}

export function groupLabel(id: NavGroupId): string {
  return navGroups.find(group => group.id === id)?.label ?? ''
}
