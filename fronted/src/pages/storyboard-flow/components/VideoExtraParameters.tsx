import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { ApiVideoMode } from '../../../api/workflow'
import { useVideoExtraParameters } from '../logic/useVideoExtraParameters'
import styles from '../styles/videoParameters.module.css'

interface Props { flow: FlowController; node: NodeView; mode?: ApiVideoMode }
export default function VideoExtraParameters({ flow, node, mode }: Props) {
  const ui = useVideoExtraParameters(flow, node)
  return <>
    {mode?.generateAudio && <label className={styles.field}><span>生成声音</span><select aria-label="生成声音" value={ui.audio} onChange={e => ui.changeAudio(e.target.value)}><option value="">默认（带声音）</option><option value="true">带声音</option><option value="false">无声</option></select></label>}
    {!!mode?.cameraMovements?.length && <label className={styles.field}><span>运镜方式</span><select aria-label="运镜方式" value={ui.camera} onChange={e => ui.changeCamera(e.target.value)}><option value="">默认</option><option value="auto">自动运镜</option><option value="fixed">固定镜头</option></select></label>}
  </>
}
