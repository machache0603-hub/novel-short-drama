// 后台动作级权限点目录。前端只按它隐藏入口、禁用写操作；真正的校验必须由后端完成。
// 后端未接入权限接口时，所有管理员按全部权限处理（与现状一致）。

export interface PermissionItem { key: string; label: string }
export interface PermissionGroup { id: string; label: string; items: PermissionItem[] }

export const permissionGroups: PermissionGroup[] = [
  { id: 'overview', label: '数据概览', items: [{ key: 'overview.view', label: '查看数据概览' }] },
  { id: 'finance', label: '收入与消费', items: [
    { key: 'finance.view', label: '查看收入与消费统计' },
    { key: 'finance.export', label: '导出收支明细' },
  ] },
  { id: 'users', label: '用户管理', items: [
    { key: 'users.view', label: '查看用户列表与详情' },
    { key: 'users.content', label: '只读查看用户内容' },
    { key: 'users.concurrency', label: '设置用户并发' },
    { key: 'users.role', label: '授予 / 撤销管理权限' },
    { key: 'users.status', label: '停用 / 启用账号' },
  ] },
  { id: 'wallet', label: '余额与兑换码', items: [
    { key: 'wallet.view', label: '查看余额、流水与兑换码' },
    { key: 'wallet.adjust', label: '充值 / 调整余额' },
    { key: 'wallet.reconcile', label: '核对结算待核对扣费' },
    { key: 'wallet.codes.create', label: '创建兑换码' },
    { key: 'wallet.codes.disable', label: '停用兑换码' },
  ] },
  { id: 'usage', label: '使用记录', items: [
    { key: 'usage.view', label: '查看使用记录与日志' },
    { key: 'usage.retry', label: '重新取回图片结果' },
    { key: 'usage.refund', label: '失败退款' },
  ] },
  { id: 'announcements', label: '站内公告', items: [
    { key: 'announcements.view', label: '查看公告' },
    { key: 'announcements.edit', label: '新建 / 编辑公告草稿' },
    { key: 'announcements.publish', label: '发布 / 下线公告' },
    { key: 'announcements.delete', label: '删除公告草稿' },
  ] },
  { id: 'providers', label: '服务商与价格', items: [
    { key: 'providers.view', label: '查看服务商' },
    { key: 'providers.edit', label: '添加 / 编辑服务商' },
    { key: 'providers.toggle', label: '启用 / 停用服务商' },
    { key: 'providers.pricing', label: '修改模型价格' },
    { key: 'providers.sync', label: '同步上游模型目录' },
  ] },
  { id: 'routes', label: '模型分组', items: [
    { key: 'routes.view', label: '查看模型分组' },
    { key: 'routes.edit', label: '新建 / 编辑分组' },
    { key: 'routes.toggle', label: '启用 / 停用分组' },
    { key: 'routes.restore', label: '恢复故障停用的服务商' },
    { key: 'routes.delete', label: '删除分组' },
  ] },
  { id: 'openapi', label: '开放 API', items: [
    { key: 'openapi.view', label: '查看模型映射与密钥' },
    { key: 'openapi.mappings', label: '管理模型映射' },
    { key: 'openapi.keys.create', label: '创建 API 密钥' },
    { key: 'openapi.keys.revoke', label: '撤销 API 密钥' },
  ] },
  { id: 'doubao', label: '豆包账号池', items: [
    { key: 'doubao.view', label: '查看账号池' },
    { key: 'doubao.import', label: '导入 / 编辑 Cookie' },
    { key: 'doubao.remote', label: '远程登录与云端浏览器操作' },
    { key: 'doubao.check', label: '检查账号状态' },
    { key: 'doubao.accounts', label: '启停账号、设置账号、恢复调度' },
    { key: 'doubao.delete', label: '删除账号' },
    { key: 'doubao.pool', label: '账号池设置（开放、价格、并发）' },
  ] },
  { id: 'settings', label: '系统设置', items: [
    { key: 'settings.view', label: '查看系统设置' },
    { key: 'settings.concurrency', label: '修改任务并发' },
    { key: 'settings.agent', label: '修改智能助手' },
    { key: 'settings.example', label: '发布 / 停用示例画布' },
    { key: 'settings.mail', label: '修改邮件服务' },
  ] },
  { id: 'monitor', label: '系统监控', items: [{ key: 'monitor.view', label: '查看系统监控' }] },
  { id: 'audit', label: '操作审计', items: [
    { key: 'audit.view', label: '查看操作审计' },
    { key: 'audit.export', label: '导出审计日志' },
  ] },
  { id: 'roles', label: '管理员与权限', items: [
    { key: 'roles.view', label: '查看角色与管理员' },
    { key: 'roles.edit', label: '新建 / 编辑 / 删除角色' },
    { key: 'roles.assign', label: '为管理员分配角色' },
  ] },
]

export const allPermissions: string[] = permissionGroups.flatMap(group => group.items.map(item => item.key))

export function permissionLabel(key: string): string {
  for (const group of permissionGroups) {
    const item = group.items.find(entry => entry.key === key)
    if (item) return `${group.label} · ${item.label}`
  }
  return key
}

export interface PermissionSet {
  source: 'legacy' | 'remote'
  superAdmin: boolean
  roleName: string
  granted: ReadonlySet<string>
}

export const legacyPermissions: PermissionSet = {
  source: 'legacy', superAdmin: true, roleName: '管理员', granted: new Set(allPermissions),
}

export function hasPermission(set: PermissionSet, key: string): boolean {
  return set.superAdmin || set.granted.has(key)
}
