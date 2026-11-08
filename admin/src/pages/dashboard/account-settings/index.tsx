import ImageModelsPage from '../image-models'
import TextModelsPage from '../text-models'
import VideoModelsPage from '../video-models'
import DoubaoPoolPage from './doubao-pool'
import { useAccountSettings } from './logic/useAccountSettings'
import styles from './styles/accountSettings.module.css'
import type { AccountSettingsTab } from '../../../hooks/useAdminRoute'

type Props = { tab: AccountSettingsTab; onSelect: (tab: AccountSettingsTab) => void }

export default function AccountSettingsPage({ tab, onSelect }: Props) {
  const { setTab, tabs } = useAccountSettings(tab, onSelect)
  return <section className={styles.page}>
    <header className={styles.header}><h1>账号设置</h1><p>管理文本、图片、视频服务商与网站豆包账号池。保存并启用后，模型会出现在用户的选择列表中。</p></header>
    <nav className={styles.tabs} aria-label="账号设置分类">{tabs.map(item => <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}>{item.label}</button>)}</nav>
    <div className={styles.content}>{tab === 'text' && <TextModelsPage />}{tab === 'image' && <ImageModelsPage />}{tab === 'video' && <VideoModelsPage />}{tab === 'doubao-pool' && <DoubaoPoolPage />}</div>
  </section>
}
