import { useAdminRoute, type AccountSettingsTab } from '../../../../hooks/useAdminRoute'
const tabs: { id: AccountSettingsTab; label: string }[] = [
  { id: 'text', label: '文本服务商' },
  { id: 'image', label: '图片服务商' },
  { id: 'video', label: '视频服务商' },
  { id: 'doubao-pool', label: '豆包账号池' },
]
export function useAccountSettings() {
  const { accountTab: tab, navigateAccount: setTab } = useAdminRoute()
  return { tab, setTab, tabs }
}
