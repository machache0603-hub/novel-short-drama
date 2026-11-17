# 管理后台预留功能接口契约

2026-11-16 管理后台重组时，以下四项功能先完成了前端界面与接口封装，后端尚未实现。前端在接口返回**纯文本 404/405**（路由未注册）或 **HTTP 501** 时显示「后端未接入」，侧栏对应入口带「预览」角标。后端按本文实现后无需修改前端即可生效；上线后请把 `admin/src/utils/adminRoutes.ts` 中对应页面的 `preview: true` 去掉。

通用约定（与现有后台接口一致）：

- 全部路由挂在 `/api/admin/` 下，经 `RequireAdmin` 鉴权，响应统一 `{ code, message, data }`；列表为 `{ list, total, page, pageSize }`，`page` 从 1 起，`pageSize` 默认 20、上限 100，分页查询必须带稳定排序。
- 金额一律为人民币**元**的十进制字符串（与钱包接口相同），内部仍按每元 1,000,000 整数单位保存。
- 写操作带 `revision`，版本不一致返回 **HTTP 409**（前端保留草稿并提示重新读取）；创建类请求带 `requestId`，同一 `requestId` 重放只返回首次结果，不重复创建。
- 后端必须做最终权限校验；前端的隐藏与禁用只是体验优化。
- 不在任何响应、审计快照或导出文件中返回密钥、Cookie、完整兑换码、签名 URL 等敏感数据。

前端封装：`admin/src/api/permissions.ts`、`finance.ts`、`auditLogs.ts`、`announcements.ts`；纯逻辑单测在 `admin/scripts/admin-console.test.mjs`。

## 1. 管理员角色与动作级权限

| 接口 | 说明 |
| --- | --- |
| `GET /api/admin/me/permissions` | **已实现（只读，2026-11-17）**。当前管理员：`{ roleId, roleName, superAdmin, permissions: string[], mode }`。尚未建立角色系统，现阶段返回 `mode="uniform"`、`roleId="admin"`、`superAdmin=true`、`permissions=[]`，明确表示“所有经服务端验证的管理员同权”，不伪造角色或逐项授权。只依据后台会话判定身份：沿用 AdminBoundary 来源校验、仅认后台 Cookie 的 Auth 与 RequireAdmin；未登录 401；普通用户（含把站内会话放进后台 Cookie）403；只读代看身份 403；不读取客户端提交的角色字段。前端：只有“接口未接入”（纯文本 404/405 或 501，后端在路由匹配前已校验管理员）时沿用旧版全部权限显示；401、403、500、网络异常和超时一律不授予权限，显示“无法进入管理工作站”并可重试或退出（`admin/src/utils/permissionLoad.ts`）。前端显示不代替后端授权，各写接口仍各自校验。 |
| `GET /api/admin/roles` | `{ list: AdminRole[] }`，`AdminRole = { id, name, description, builtin, superAdmin, permissions, memberCount, revision, updatedAt }`。 |
| `POST /api/admin/roles` | `{ name, description, permissions, requestId }` → `AdminRole`。名称唯一。 |
| `PUT /api/admin/roles/{id}` | `{ name, description, permissions, revision }` → `AdminRole`；内置超级管理员角色不可修改（403）。 |
| `DELETE /api/admin/roles/{id}` | `{ revision }`；内置角色或仍有成员的角色拒绝删除（409）。 |
| `GET /api/admin/admins` | `{ list: AdminMember[] }`，`AdminMember = { userId, nickname, account(脱敏), roleId, roleName, superAdmin, lastActiveAt?, revision }`。 |
| `PUT /api/admin/admins/{userId}/role` | `{ roleId, revision }` → `AdminMember`；不允许修改自己的角色，至少保留一名超级管理员。 |

权限点为「页面.动作」字符串，完整目录在 `admin/src/utils/permissionCatalog.ts`（每页第一个为查看权限，其余为写操作，如 `users.status`、`wallet.codes.create`、`usage.refund`、`doubao.delete`、`roles.assign`）。后端应以同一份目录校验对应接口；未知权限点忽略。用户在「用户管理」被设为管理员后默认分配的角色由后端决定（建议为最小权限的只读角色）。

## 2. 操作审计

| 接口 | 说明 |
| --- | --- |
| `GET /api/admin/audit-logs` | 查询参数 `page, pageSize, q, adminId, category, result(success/failure), from, to`（时间为 ISO，`to` 为结束日次日零点，与使用记录相同）。按时间倒序。 |
| `GET /api/admin/audit-logs/{id}` | 单条详情，含 `before` / `after` 快照（已去除敏感字段）。 |
| `GET /api/admin/audit-logs/export` | 同样的筛选条件，返回 CSV（`Content-Disposition: attachment`）。 |

`AuditLog = { id, createdAt, adminId, adminName, category, action, actionLabel, targetType, targetId, targetLabel, summary, result, ip, requestId?, before?, after? }`。`category` 取值：`user / wallet / usage / provider / route / openapi / doubao / settings / announcement / role / session`。日志只追加，不提供修改与删除接口；建议在各模块写接口成功或失败后统一记录。

## 3. 收入与消费统计

| 接口 | 说明 |
| --- | --- |
| `GET /api/admin/finance/summary?days=7\|30\|90` | 北京时间按日汇总，见下方结构。 |
| `GET /api/admin/finance/export?days=…` | 同范围的逐日 CSV。 |

```text
FinanceSummary = {
  from, to, currency: 'CNY',
  totals:   { recharge, redeem, consumption, refund, net, payingUsers, chargedRequests },
  previous?: 上一同长度周期的 totals（用于环比，可省略）,
  trend:    [{ date: 'YYYY-MM-DD', income /* 充值+兑换 */, consumption, refund }],
  byModel:  [{ model, kind: 'text'|'image'|'video', amount, count }],   // 按金额降序，建议前 10
  topUsers: [{ userId, nickname, amount, count }],                       // 按金额降序，建议前 10
}
```

数据来源为钱包流水与结算记录；`net = consumption - refund`。缺少真实用量、仍待核对的扣费不计入，避免估算。

## 4. 站内公告（后台一侧）

| 接口 | 说明 |
| --- | --- |
| `GET /api/admin/announcements?status&page&pageSize` | `status` 为 `draft / scheduled / active / ended / offline`，空为全部。 |
| `POST /api/admin/announcements` | 新建草稿：`AnnouncementInput + requestId`。 |
| `PUT /api/admin/announcements/{id}` | `AnnouncementInput + revision`；已结束的公告不可编辑。 |
| `POST /api/admin/announcements/{id}/publish` | `{ revision }`；按 `startsAt` 判定为待生效或生效中。 |
| `POST /api/admin/announcements/{id}/offline` | `{ revision }`；立即停止展示，可再次编辑与发布。 |
| `DELETE /api/admin/announcements/{id}` | `{ revision }`；仅草稿可删除。 |

```text
AnnouncementInput = {
  title (≤80), body (≤2000，纯文本), level: 'info'|'warning'|'critical',
  placements: ('banner'|'popup'|'inbox')[]  // 顶部横幅 / 登录后弹窗（确认后不再显示）/ 通知中心
  audience: 'all'|'users', userIds: number[] (≤500, audience=users 时必填),
  startsAt: ISO|''（空为发布即生效）, endsAt: ISO|''（空为长期）, dismissible: boolean,
}
Announcement = AnnouncementInput + { id, status, revision, createdAt, updatedAt, publishedAt?, createdBy?, stats?: { recipients?, reads? } }
```

用户端的展示与已读接口（例如 `GET /api/announcements/active`、`POST /api/announcements/{id}/read`）由用户端实现时另行定义，本次不改用户端。
