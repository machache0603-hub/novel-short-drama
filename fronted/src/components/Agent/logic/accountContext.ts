import { createContext } from 'react'
import type { ApiUser } from '../../../api/user'
import type { Theme } from '../../../hooks/useTheme'

// 应用提供登录账户与全局主题，助手不另建会话或重复查询用户资料。
export interface AgentAccountSource {
  user: ApiUser | null
  theme: Theme
  onToggleTheme: () => void
  onLogout: () => void
}
export const AgentAccountContext = createContext<AgentAccountSource | null>(null)
