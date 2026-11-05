import type { TaskDefaults } from '../../../api/taskDefaults'
import { useTaskDefaultsDialog } from '../logic/useTaskDefaultsDialog'
import FlowSelect from './FlowSelect'
import TaskDefaultParameter from './TaskDefaultParameter'
import styles from '../styles/taskDefaultsDialog.module.css'
import type { TaskDefaultCatalogCache } from '../logic/taskDefaultLoading'

interface Props { onLoaded: (value: TaskDefaults) => void; onSaved: (value: TaskDefaults) => void; onClose: () => void; initialValue?: TaskDefaults; initialCatalog: TaskDefaultCatalogCache; onCatalogLoaded: (cache: TaskDefaultCatalogCache) => void }
export default function TaskDefaultsDialog({ onSaved, onClose, onLoaded, initialValue, initialCatalog, onCatalogLoaded }: Props) {
  const ui = useTaskDefaultsDialog(onSaved, onClose, onLoaded, initialValue, initialCatalog, onCatalogLoaded)
  const { setDialogEl } = ui
  return <div className={styles.overlay} onMouseDown={ui.onOverlay}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="模板设置" tabIndex={-1} ref={setDialogEl} onKeyDown={ui.onKeyDown}>
      <header className={styles.header}><div><span className={styles.eyebrow}>新任务的起点</span><h2>模板设置</h2><p>设置各类任务的初始内容，同一账号的画布共用。</p></div><button className={styles.close} aria-label="关闭模板设置" disabled={ui.busy} onClick={ui.close}>×</button></header>
      <div className={styles.body}>
        <nav className={styles.tabs} aria-label="任务模板类型">{ui.tabs.map(tab => <button key={tab.kind} className={styles.tab} aria-pressed={ui.kind === tab.kind} disabled={ui.busy} onClick={() => ui.setKind(tab.kind)}><span className={styles.icon} aria-hidden="true">{tab.icon}</span><span><strong>{tab.name}</strong><small>{tab.description}</small></span><span className={styles.dot} data-enabled={tab.enabled} /></button>)}</nav>
        <div className={styles.content}>
          {ui.loading ? <div className={styles.empty} role="status">正在读取模板设置…</div> : !ui.ready ? <div className={styles.empty}>暂时无法读取模板，请重新加载。</div> : <>
            {ui.kind === 'image' && <section className={styles.presets} aria-label="图片分类预设">
              <div className={styles.presetHeader}><div><h3>分类预设</h3><p>每个分类对应一套提示词。保存后，创建图片时可选择；没有分类则直接创建。</p></div><button className={styles.button} disabled={ui.busy || !ui.canAddPreset} onClick={ui.addPreset}>＋ 新增分类</button></div>
              <div className={styles.presetList}>
                <button className={styles.presetTab} aria-pressed={!ui.preset} disabled={ui.busy} onClick={() => ui.selectPreset('')}>通用默认</button>
                {ui.presets.map(preset => <button key={preset.id} className={styles.presetTab} title={preset.name} aria-pressed={ui.presetId === preset.id} disabled={ui.busy} onClick={() => ui.selectPreset(preset.id)}>{preset.name || '未命名分类'}</button>)}
              </div>
              {ui.preset && <div className={styles.presetEditor}><label className={styles.field}><span>分类名称</span><input aria-label="图片分类名称" maxLength={50} value={ui.preset.name} disabled={ui.busy} placeholder="例如：角色三视图" onChange={e => ui.renamePreset(e.target.value)} /></label><button className={styles.button} disabled={ui.busy || !ui.canAddPreset} onClick={ui.copyPreset}>复制分类</button><button className={`${styles.button} ${styles.delete}`} disabled={ui.busy} onClick={ui.deletePreset}>删除分类</button></div>}
            </section>}
            <div className={styles.sectionTitle}><div><h3>{ui.preset ? ui.preset.name || '未命名分类' : ui.title}</h3><p>{ui.preset ? '创建时选择此分类，即可填入以下内容。' : '新建时自动填入，之后仍可在任务中自由修改。'}</p></div>{!ui.preset && <label className={styles.enable}><input type="checkbox" aria-label="启用此类任务模板" checked={ui.item.enabled} disabled={ui.busy} onChange={e => ui.patch({ enabled: e.target.checked })} /><span>启用模板</span></label>}</div>
            {!ui.item.enabled && <p className={styles.notice}>启用后使用这里的设置；未启用时沿用最近使用的模型与参数。</p>}
            {ui.hasModel && (ui.catalogPending || ui.catalogError) && <div className={styles.catalogStatus} role="status"><span>{ui.catalogPending ? ui.catalogReady ? '正在更新模型列表…' : '模型列表加载中，可先编辑分类和提示词。' : ui.catalogError}</span>{ui.catalogError && !ui.catalogPending && <button className={styles.textButton} disabled={ui.busy} onClick={ui.retryCatalog}>重试模型列表</button>}</div>}
            <fieldset className={styles.fields} disabled={ui.busy || !ui.item.enabled}>
              {ui.preset && <label className={`${styles.prompt} ${styles.presetPrompt}`}><span>预设提示词 <small>填入任务编辑栏</small></span><textarea aria-label="初始提示词" value={ui.item.prompt} placeholder="填写此分类的基础提示词…" onChange={e => ui.patch({ prompt: e.target.value })} /><span className={styles.count} data-over={ui.chars > 50000}>{ui.chars.toLocaleString()} / 50,000 字</span></label>}
              <div className={styles.topFields}>
                {ui.preset ? <div className={styles.field}><span>任务名称</span><p className={styles.parameterHint}>新建时使用“图片”，生成时按编辑栏的当前提示词自动取名。</p></div> : <label className={styles.field}><span>初始任务名称 <small>选填</small></span><input aria-label="初始任务名称" maxLength={100} value={ui.item.title ?? ''} placeholder="留空使用默认名称" onChange={e => ui.patch({ title: e.target.value })} /></label>}
                {ui.hasModel && <div className={styles.field}><span>默认模型</span><FlowSelect aria-label="模板模型" kind="task-model" value={ui.item.model ?? ''} options={ui.modelOptions} disabled={ui.busy || !ui.item.enabled || !ui.catalogReady} onChange={ui.changeModel} /></div>}
              </div>
              {ui.kind === 'image' && <fieldset className={styles.parameterBlock} disabled={!ui.item.model}>
                <legend>图片初始参数</legend><p className={styles.parameterHint}>{ui.parameterHint}</p>
                <div className={styles.parameters}>
                <TaskDefaultParameter label="画面比例" aria-label="模板图片比例" value={ui.item.model ? ui.image.ratio : ''} options={ui.imageRatioOptions} onChange={value => ui.patchImage({ aspectRatio: value })} disabled={ui.parameterDisabled} />
                <TaskDefaultParameter label="画质（分辨率）" aria-label="模板图片分辨率" value={ui.item.model ? ui.image.resolution : ''} options={ui.imageResolutionOptions} onChange={value => ui.patchImage({ resolution: value })} disabled={ui.parameterDisabled} />
                <TaskDefaultParameter label="图片质量" aria-label="模板图片质量" value={ui.item.model ? ui.image.quality : ''} options={ui.imageQualityOptions} onChange={ui.changeQuality} disabled={ui.parameterDisabled || !ui.image.qualities.length} />
                </div>
                {ui.item.model && ui.catalogReady && !ui.image.qualities.length && <p className={styles.parameterNote}>此模型的图片质量由模型决定，可在上方设置画面比例和分辨率。</p>}
              </fieldset>}
              {ui.kind === 'video' && <fieldset className={styles.parameterBlock} disabled={!ui.item.model}>
                <legend>视频初始参数</legend><p className={styles.parameterHint}>{ui.parameterHint}</p>
                <div className={styles.parameters}>
                  <TaskDefaultParameter label="生成模式" aria-label="模板视频模式" value={ui.video.mode || ui.mode?.id || ''} options={ui.modeOptions} onChange={ui.changeMode} disabled={ui.parameterDisabled} />
                  <TaskDefaultParameter label="视频时长" aria-label="模板视频时长" value={ui.video.durationSec || ''} options={ui.durationOptions} onChange={ui.changeDuration} disabled={ui.parameterDisabled} />
                  <TaskDefaultParameter label="画面比例" aria-label="模板视频比例" value={ui.video.aspectRatio || ''} options={ui.ratioOptions} onChange={value => ui.patchVideo({ aspectRatio: value })} disabled={ui.parameterDisabled} />
                  <TaskDefaultParameter label="画质（分辨率）" aria-label="模板视频分辨率" value={ui.video.resolution || ''} options={ui.resolutionOptions} onChange={value => ui.patchVideo({ resolution: value })} disabled={ui.parameterDisabled} />
                  <TaskDefaultParameter label="生成声音" aria-label="模板视频声音" value={ui.audioValue} options={ui.audioOptions} onChange={ui.changeAudio} disabled={ui.parameterDisabled || !ui.mode?.generateAudio} />
                  <TaskDefaultParameter label="运镜方式" aria-label="模板视频运镜" value={ui.video.cameraMovement || ''} options={ui.cameraOptions} onChange={value => ui.patchVideo({ cameraMovement: value })} disabled={ui.parameterDisabled || !ui.mode?.cameraMovements?.length} />
                  <label className={styles.field}><span>随机种子 <small>选填</small></span><input aria-label="模板视频种子" disabled={!ui.mode?.seed || !ui.catalogReady} type="number" min="1" max="999999999999999" step="1" value={ui.video.seed ?? ''} placeholder={ui.mode?.seed ? '留空随机' : ui.item.model ? '该模型不支持种子设置' : '选择模型后设置'} onChange={e => ui.changeSeed(e.target.value)} /></label>
                </div>
                {ui.mode?.imageMin && ui.mode.imageMin > 0 ? <p className={styles.hint}>此模式需要参考图。新建任务后添加素材，再开始生成。</p> : null}
              </fieldset>}
              {!ui.preset && <label className={styles.prompt}><span>初始提示词 <small>填入任务编辑栏</small></span><textarea aria-label="初始提示词" value={ui.item.prompt} placeholder="填写每次新建这类任务时需要的基础内容…" onChange={e => ui.patch({ prompt: e.target.value })} /><span className={styles.count} data-over={ui.chars > 50000}>{ui.chars.toLocaleString()} / 50,000 字</span></label>}
            </fieldset>
            {(ui.contentError || ui.parameterError) && <p className={styles.error} role="alert">{ui.contentError || ui.parameterError}</p>}
          </>}
        </div>
      </div>
      <footer className={styles.footer}>
        {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
        <div className={styles.footerRow}><button className={styles.textButton} disabled={!ui.ready || ui.loading || ui.busy} onClick={ui.reset}>{ui.resetLabel}</button><span className={styles.footerHint} role="status" data-saved={ui.saved}>{ui.saved ? '✓ 已保存，可继续修改其他预设' : '仅影响新建任务 · 保存后可继续编辑'}</span><button className={styles.button} disabled={ui.loading || ui.busy} title="重新读取服务器设置，丢弃未保存的修改" onClick={ui.reload}>重新加载</button><button className={styles.button} disabled={ui.busy} title="关闭窗口，未保存的修改将丢弃" onClick={ui.close}>关闭</button><button className={`${styles.button} ${styles.primary}`} disabled={!ui.ready || ui.loading || ui.busy} onClick={ui.save}>{ui.busy ? '保存中…' : '保存设置'}</button></div>
      </footer>
    </section>
  </div>
}
