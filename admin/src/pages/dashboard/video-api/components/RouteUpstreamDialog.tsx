import RouteUpstream from '../../../../components/RouteUpstream'
import type { VideoApiController } from '../logic/useVideoApi'
import VideoApiDialog from './VideoApiDialog'
import styles from '../styles/videoApi.module.css'

interface Props { ui: VideoApiController }

export default function RouteUpstreamDialog({ ui }: Props) {
  return ui.upstreamTarget ? <VideoApiDialog title="查看上游与价格" busy={false} onClose={ui.closeModal}>
    <div className={styles.formBody}><RouteUpstream key={ui.upstreamTarget.ref} kind="video" model={ui.upstreamTarget.model} /></div>
    <footer className={styles.dialogFooter}><button type="button" onClick={ui.closeModal}>关闭</button></footer>
  </VideoApiDialog> : null
}
