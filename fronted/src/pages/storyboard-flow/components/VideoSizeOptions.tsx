import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { videoEditorView } from '../logic/useVideoEditor'
import { useVideoSizeOptions } from '../logic/useVideoSizeOptions'
import VideoExtraParameters from './VideoExtraParameters'
import styles from '../styles/videoSizeOptions.module.css'
interface Props { flow: FlowController; node: NodeView; view: ReturnType<typeof videoEditorView> }
export default function VideoSizeOptions({ flow, node, view }: Props) {
  const { ratioName, resolutionName, resolutions } = useVideoSizeOptions(view.resolutionChoices)
  return <div className={styles.panel} role="group" aria-label="视频尺寸设置">
    <fieldset><legend>选择比例</legend><div className={styles.segment} role="radiogroup" aria-label="视频画面比例">
      {view.ratios.map(item => <label key={item.value} className={styles.ratio} data-selected={(node.video.aspectRatio ?? '') === item.value}>
        <input type="radio" name={ratioName} value={item.value} checked={(node.video.aspectRatio ?? '') === item.value} onChange={() => flow.updateVideoParams(node.id, { aspectRatio: item.value })} />
        <span className={styles.ratioIcon} data-ratio={item.value} aria-hidden="true" /><span>{item.label}</span>
      </label>)}
    </div></fieldset>
    <fieldset><legend>选择分辨率</legend><div className={styles.segment} role="radiogroup" aria-label="视频分辨率">
      {resolutions.map(item => <label key={item.value} className={styles.resolution} data-selected={(node.video.resolution ?? '') === item.value} data-disabled={item.disabled}>
        <input type="radio" name={resolutionName} value={item.value} checked={(node.video.resolution ?? '') === item.value} disabled={item.disabled} onChange={() => flow.updateVideoParams(node.id, { resolution: item.value })} />{item.label}
      </label>)}
    </div></fieldset>
    {(view.mode?.generateAudio || !!view.mode?.cameraMovements?.length) && <fieldset><legend>附加参数</legend><VideoExtraParameters flow={flow} node={node} mode={view.mode} /></fieldset>}
  </div>
}
