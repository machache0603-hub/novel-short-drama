import PageHeader from '../../../components/PageHeader'
import SectionCard from '../../../components/SectionCard'
import SubTabs from '../../../components/SubTabs'
import { tabPanelProps } from '../../../components/SubTabs/logic/useSubTabs'
import ui from '../../../styles/ui.module.css'
import { settingsTabs } from '../../../utils/adminRoutes'
import ConcurrencySettings from './components/ConcurrencySettings'
import AgentSettingsPage from './agent'
import ExampleCanvas from './components/ExampleCanvas'
import MailSettings from './components/MailSettings'
import styles from './styles/settings.module.css'

interface Props {
  tab: string
  onSelect: (tab: string) => void
}

// 四个子页同时挂载、仅显示当前项：切换子页不会丢失尚未保存的输入。
export default function SettingsPage({ tab, onSelect }: Props) {
  return (
    <section className={styles.page}>
      <PageHeader eyebrow="系统" title="系统设置" description="管理平台的任务并发、示例画布、邮件服务与注册说明。各项保存后立即生效。" />
      <SubTabs label="系统设置分类" idPrefix="settings" tabs={settingsTabs} active={tab} onSelect={onSelect} />
      <div {...tabPanelProps('settings', tab)} className={styles.panel}>
        <div hidden={tab !== 'agent'}><AgentSettingsPage /></div>
        <div hidden={tab !== 'concurrency'}><ConcurrencySettings /></div>
        <div hidden={tab !== 'example'}><ExampleCanvas /></div>
        <div hidden={tab !== 'mail'}><MailSettings /></div>
        <div hidden={tab !== 'registration'}>
          <SectionCard title="注册与邀请关系" description="注册方式与邀请关系的说明，供运营核对。">
            <ul className={styles.notes}>
              <li>用户通过手机或邮箱验证码注册，邀请码为选填项，用于记录邀请人，不替代验证码。</li>
              <li>每个账号拥有自己的邀请码。可在「用户管理」查看个人邀请码和邀请人账号 ID；用户也可在侧边栏复制自己的邀请码。</li>
              <li>邮箱验证码依赖「邮件服务」配置；未启用 SMTP 时邮箱注册无法收到验证码。</li>
            </ul>
            <p className={ui.hint}>历史账号缺省无邀请人，不会通过旧的通用邀请码推断或回填邀请关系。</p>
          </SectionCard>
        </div>
      </div>
    </section>
  )
}
