import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { videoEditorView } from '../logic/useVideoEditor'
import { useVideoDurationOptions } from '../logic/useVideoDurationOptions'
import styles from '../styles/videoDurationOptions.module.css'
interface Props { flow: FlowController; node: NodeView; view: ReturnType<typeof videoEditorView> }
export default function VideoDurationOptions({ flow, node, view }: Props) {
  const options = useVideoDurationOptions(view.durationChoices, node.video.durationSec || 0)
  return <DurationControl flow={flow} node={node} options={options} />
}
function DurationControl({ flow, node, options }: { flow: FlowController; node: NodeView; options: ReturnType<typeof useVideoDurationOptions> }) {
  return <details className={styles.control}>
    <summary aria-label="视频时长（秒）">{options.label}</summary>
    <div className={styles.panel} role="group" aria-label="时长设置">
      <span>选择视频生成时长</span>
      <div className={styles.row}>
        <input className={styles.slider} type="range" aria-label="视频时长滑杆" aria-valuetext={options.label} min={options.sliderMin} max={options.sliderMax} disabled={options.sliderMin === options.sliderMax} step={1} value={options.rangeValue} onChange={e => flow.updateVideoParams(node.id, { durationSec: options.fromSlider(e.target.value) })} />
        <div className={styles.number}><input type="number" aria-label="视频时长数值" min={options.min} max={options.max} step={1} value={node.video.durationSec || ''} placeholder="默认" aria-invalid={options.invalid} onChange={e => flow.updateVideoParams(node.id, { durationSec: e.target.value === '' ? 0 : Number(e.target.value) })} /><span>s</span></div>
      </div>
    </div>
  </details>
}
