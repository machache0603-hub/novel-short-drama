import PageHeader from '../../../components/PageHeader'
import SubTabs from '../../../components/SubTabs'
import { tabPanelProps } from '../../../components/SubTabs/logic/useSubTabs'
import { providerTabs } from '../../../utils/adminRoutes'
import ImageModelsPage from '../image-models'
import TextModelsPage from '../text-models'
import VideoModelsPage from '../video-models'
import styles from './styles/providers.module.css'

interface Props {
  tab: string
  onSelect: (tab: string) => void
}

// 原「账号设置」：文本 / 图片 / 视频服务商与模型价格，子页与地址 #/providers/<类型> 同步。
export default function ProvidersPage({ tab, onSelect }: Props) {
  return (
    <section className={styles.page}>
      <PageHeader
        eyebrow="模型与渠道"
        title="服务商与价格"
        description="管理文本、图片、视频服务商的接口、型号与本站售价。服务商启用后，还需在「模型分组」中绑定并启用，用户才能选择。"
      />
      <SubTabs label="服务商类型" idPrefix="providers" tabs={providerTabs} active={tab} onSelect={onSelect} />
      <div {...tabPanelProps('providers', tab)} className={styles.panel}>
        {tab === 'text' && <TextModelsPage />}
        {tab === 'image' && <ImageModelsPage />}
        {tab === 'video' && <VideoModelsPage />}
      </div>
    </section>
  )
}
