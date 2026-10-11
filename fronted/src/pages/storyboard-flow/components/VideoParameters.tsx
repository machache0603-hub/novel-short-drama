import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { videoEditorView } from '../logic/useVideoEditor'
import VideoParameterSelect from './VideoParameterSelect'
import FlowSelect from './FlowSelect'
import { IconSliders } from './FlowIcons'
import styles from '../styles/videoParameters.module.css'

interface Props { flow: FlowController; node: NodeView; view: ReturnType<typeof videoEditorView> }

export default function VideoParameters({ flow, node, view }: Props) {
  return (
    <section className={styles.card} aria-label="生成配置">
      <div className={styles.cardHeading}><span className={styles.cardIcon}><IconSliders /></span><h3>生成配置</h3></div>
      <div className={styles.field}><span>视频模型</span>
        <FlowSelect aria-label="视频模型" kind="model" value={view.modelValue} options={view.modelChoices} onChange={(value) => flow.updateVideoModelRef(node.id, value)} />
      </div>
      <div className={styles.modelFoot}><button className={styles.textButton} onClick={() => flow.openVideoModelDialog(node.id)}>管理 / 添加模型</button></div>
      <div className={styles.divider} />
      <div className={styles.compactParameters} role="group" aria-label="视频基本参数">
        <VideoParameterSelect label="视频模式" aria-label="视频生成模式" align="start" value={view.modeValue} options={view.modeChoices} onChange={(value) => flow.setVideoMode(node.id, value)} />
        <VideoParameterSelect label="视频时长" aria-label="视频时长（秒）" align="center" value={node.video.durationSec || ''} options={view.durationChoices} defaultHint={view.options.durationPlaceholder} onChange={(value) => flow.updateVideoParams(node.id, { durationSec: value === '' ? 0 : Number(value) })} />
        <VideoParameterSelect label="画面比例" aria-label="视频画面比例" align="center" value={node.video.aspectRatio ?? ''} options={view.ratios} defaultHint={view.options.ratioDefaultLabel} onChange={(value) => flow.updateVideoParams(node.id, { aspectRatio: value })} />
        <VideoParameterSelect label="分辨率" aria-label="视频分辨率" align="end" value={node.video.resolution ?? ''} options={view.resolutionChoices} defaultHint={view.options.defaultLabel} onChange={(value) => flow.updateVideoParams(node.id, { resolution: value })} />
      </div>
      {view.mode?.seed && <div className={styles.section}><label className={styles.field}><span>随机种子 · Seed</span><input type="number" aria-label="随机种子" min={1} max={999999999999999} step={1} value={node.video.seed ?? ''} placeholder="留空：每次生成随机种子" onChange={(e) => flow.updateVideoParams(node.id, { seed: e.target.value === '' ? null : Number(e.target.value) })} /></label><p className={styles.hint}>范围 1～999999999999999；留空每次随机。</p></div>}
      {view.parameterError && <p className={styles.error} role="alert">{view.parameterError}</p>}
      <details className={styles.help}><summary>当前模型支持范围</summary><p className={styles.hint}>{view.options.hint}</p>{view.mode && <p className={styles.hint}>工作流 ID：{view.mode.workflow} · 提示词最多 {view.mode.promptMax} 字{!view.mode.seed && ' · 未开放 Seed 参数'}</p>}</details>
    </section>
  )
}

export function VideoAdvancedSettings({ flow, node, view }: Props) {
  return (
    <div className={styles.advanced}>
      <label className={styles.field}><span>任务名称</span><input value={node.title} onChange={(e) => flow.updateTitle(node.id, e.target.value)} /></label>
      <div className={styles.parameterGrid}>
        <label className={styles.field}><span>读取记忆</span><input defaultValue={node.readsText} placeholder="角色卡、术语表" onBlur={(e) => flow.updateReads(node.id, e.target.value)} /></label>
        <label className={styles.field}><span>写入记忆</span><input defaultValue={node.writesText} placeholder="视频结果" onBlur={(e) => flow.updateWrites(node.id, e.target.value)} /></label>
      </div>
      <section className={styles.section}>
        <div className={styles.sectionHeading}><h3>视频文件</h3></div>
        <p className={styles.hint}>{view.mode?.videoMax ? '上传的视频将作为全能参考素材发送给所选模型。' : '上传视频用于画布预览，不作为 H3 的参考输入；生成结果优先显示。'}</p>
        {view.attachments.map((item) => <div className={styles.file} key={item.assetId}><span>{item.name}</span><button className={styles.textButton} onClick={() => flow.removeAttachment(node.id, item.assetId)}>移除</button></div>)}
        <div className={styles.actions}><button className={styles.button} onClick={() => flow.pickAttachFilesFor(node.id, 'video/*')}>上传视频</button><button className={styles.button} onClick={() => flow.openAssetPickerFor(node.id, 'video')}>从资产库选择</button></div>
      </section>
    </div>
  )
}
