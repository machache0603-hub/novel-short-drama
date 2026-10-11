import { useState } from 'react'
export type AccountSettingsTab = 'text' | 'image' | 'video'
const tabs: { id: AccountSettingsTab; label: string }[] = [
  { id: 'text', label: '文本服务商' },
  { id: 'image', label: '图片服务商' },
  { id: 'video', label: '视频服务商' },
]
export function useAccountSettings() {
  const [tab, setTab] = useState<AccountSettingsTab>('image')
  return { tab, setTab, tabs }
}
