import type { CanvasBatchController } from '../logic/useCanvasBatch'
import { useFlowDialog } from '../logic/useFlowDialog'
import FlowSelect from './FlowSelect'
import BatchPromptImportFields from './BatchPromptImportFields'
import BatchPromptPreview from './BatchPromptPreview'
import styles from '../styles/canvasBatch.module.css'

interface Props { ui:CanvasBatchController }
export default function CanvasBatchDialog({ui}:Props){
  const {setDialogEl,onKeyDown,onOverlay}=useFlowDialog(ui.close)
  const creating=ui.scope==='create'
  return <div className={styles.overlay} onMouseDown={onOverlay}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label="批量视频任务" tabIndex={-1} ref={setDialogEl} onKeyDown={onKeyDown}>
    <header className={styles.header}><div><h2>{creating?'新建批量视频任务':`批量设置 · ${ui.groupName}`}</h2><p>{creating?'创建在当前画布 · 提示词、模型与参考图在创建时一并填入；之后在分组标题栏设置与发送':'只作用于本批次的任务 · 按列表顺序导入、配置和生成'}</p></div><div className={styles.actions}><button className={styles.button} onClick={ui.resetSettings} disabled={ui.busy} title="只重置当前分组的批量设置，保留画布任务">重置批量设置</button><button className={styles.button} onClick={ui.close} disabled={ui.busy} aria-label="关闭批量任务">关闭</button></div></header>
    {!creating&&ui.groupActive&&ui.batch&&<section className={styles.controlBar} aria-label="批次操作"><div><strong>{ui.summary}</strong><p>{ui.batch.message||'关闭窗口不影响进度；取消尚未提交项会保留画布任务、提示词与素材。'}</p></div><div className={styles.actions}>
      {ui.batch.status==='running'&&<button className={styles.button} disabled={ui.busy} onClick={()=>void ui.control('pause')}>暂停后续任务</button>}
      {ui.batch.status==='paused'&&<button className={styles.button} disabled={ui.busy} onClick={()=>void ui.control('resume')}>继续剩余任务</button>}
      {ui.locked&&ui.batch.status!=='cancelled'&&<button className={styles.button} disabled={ui.busy} onClick={()=>void ui.control('cancel')}>取消尚未提交</button>}
      {ui.reviewCount>0&&<button className={styles.button} disabled={ui.busy} title="不会重新生成；豆包网页中已提交的生成不受影响" onClick={()=>void ui.endReview()}>结束待核对的 {ui.reviewCount} 项等待</button>}
    </div></section>}
    <div className={styles.body}>
      <div className={styles.config}>
        {creating&&<section className={styles.section}><h3>1 · 创建任务块</h3><div className={styles.grid}>
          <label>数量<input aria-label="批量任务数量" type="number" min={1} max={100} value={ui.count} onChange={e=>ui.setCount(Number(e.target.value))}/></label>
          <label>起始编号<input aria-label="起始编号" inputMode="numeric" value={ui.start} onChange={e=>ui.setStart(e.target.value)} placeholder="1 或 001"/></label>
          <label>名称前缀<input aria-label="名称前缀" value={ui.prefix} onChange={e=>ui.setPrefix(e.target.value)} placeholder="可留空，例如：镜头" maxLength={40}/></label>
          <label>每行数量<input aria-label="每行任务数量" type="number" min={1} max={10} value={ui.columns} onChange={e=>ui.setColumns(Number(e.target.value))}/></label>
        </div><p className={styles.hint}>命名预览：{ui.names[0]??'—'}、{ui.names[1]??'—'} … {ui.names.at(-1)??'—'}。输入 001 可保留补零。</p>
        {ui.creationError&&<p className={styles.error}>{ui.creationError}</p>}
        <button className={styles.primary} disabled={ui.busy||!!ui.creationError} onClick={ui.create}>创建到画布</button></section>}
        <section className={styles.section}><h3>{creating?'2 · 提示词（可选）':'1 · 提示词导入'}</h3><BatchPromptImportFields ui={ui}/>
          {creating?<p className={styles.hint}>创建时按顺序填入每个新任务；分段数量需与创建数量一致，也可以留空稍后在本批次的「设置」中导入。</p>:<>
          <label className={styles.check}><input type="checkbox" checked={ui.overwrite} onChange={e=>ui.setOverwrite(e.target.checked)}/>覆盖已有提示词</label>
          <button className={styles.button} disabled={ui.chosenActive||ui.busy||!ui.chosenCount||ui.importer.pending||!!ui.parsed.error} onClick={ui.importPrompts}>按顺序导入所选任务</button>
          <p className={styles.hint}>未勾选覆盖时只填空白任务。数量不一致时不导入，不丢弃任何段落。</p></>}
        </section>
        <section className={styles.section}><h3>{creating?'3 · 模型与参数':'2 · 模型与参数'}</h3><FlowSelect kind="model" aria-label="批量视频模型" value={ui.modelRef} options={[{value:'',label:'选择视频模型'},...ui.modelChoices]} onChange={ui.chooseModel}/>
          <div className={styles.grid}><label>生成模式<select aria-label="批量生成模式" value={ui.params.mode??ui.mode?.id??''} onChange={e=>ui.editParams({mode:e.target.value as 'text'|'omni'|'frames'|'first'})}><option value="">模型默认</option>{ui.modes.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label>时长（秒）<input aria-label="批量视频时长" type="number" min={ui.mode?.durationMin??1} max={ui.mode?.durationMax} value={ui.params.durationSec??''} placeholder="默认" onChange={e=>ui.editParams({durationSec:Number(e.target.value)||0})}/></label>
          <label>画面比例<select aria-label="批量画面比例" value={ui.params.aspectRatio??''} onChange={e=>ui.editParams({aspectRatio:e.target.value})}><option value="">模型默认</option>{(ui.mode?.aspectRatios??['16:9','9:16','1:1']).map(value=><option key={value}>{value}</option>)}</select></label>
          <label>分辨率<select aria-label="批量分辨率" value={ui.params.resolution??''} onChange={e=>ui.editParams({resolution:e.target.value})}><option value="">模型默认</option>{(ui.mode?.resolutions??[]).map(value=><option key={value}>{value}</option>)}</select></label></div>
          {ui.mode?.seed&&<label>随机种子<input aria-label="批量随机种子" type="number" value={ui.params.seed??''} placeholder="留空随机" onChange={e=>ui.editParams({seed:e.target.value?Number(e.target.value):null})}/></label>}
          {ui.mode?.generateAudio&&<label className={styles.check}><input type="checkbox" checked={ui.params.generateAudio??false} onChange={e=>ui.editParams({generateAudio:e.target.checked})}/>生成音频</label>}
          {!!ui.mode?.cameraMovements?.length&&<label>运镜<select aria-label="批量运镜" value={ui.params.cameraMovement??''} onChange={e=>ui.editParams({cameraMovement:e.target.value})}><option value="">模型默认</option>{ui.mode.cameraMovements.map(value=><option key={value}>{value}</option>)}</select></label>}
          {(ui.mode?.id==='first'||ui.mode?.id==='frames')&&<label>公共首帧<select aria-label="批量首帧" value={ui.params.firstFrameAssetId??''} onChange={e=>ui.editParams({firstFrameAssetId:e.target.value})}><option value="">分别在任务块中选择</option>{ui.references.filter(r=>r.selected).map(r=><option key={r.nodeId} value={r.attachment.assetId}>{r.title}</option>)}</select></label>}
          {ui.mode?.id==='frames'&&<label>公共尾帧<select aria-label="批量尾帧" value={ui.params.lastFrameAssetId??''} onChange={e=>ui.editParams({lastFrameAssetId:e.target.value})}><option value="">分别在任务块中选择</option>{ui.references.filter(r=>r.selected).map(r=><option key={r.nodeId} value={r.attachment.assetId}>{r.title}</option>)}</select></label>}
          {creating?<p className={styles.hint}>创建时用于每个新任务。</p>:<button className={styles.button} onClick={ui.applySettings} disabled={ui.chosenActive||ui.busy||!ui.modelRef||!ui.chosenCount}>应用到所选任务</button>}
        </section>
        <section className={styles.section}><h3>{creating?'4 · 公共参考图':'3 · 公共参考图'}</h3><p className={styles.hint}>选择当前画布的图片，原参考图保留。每个任务仍可单独调整或匹配参考图。</p>
          <div className={styles.references}>{ui.references.map(r=><label key={r.nodeId} className={styles.check}><input type="checkbox" checked={r.selected} onChange={()=>ui.toggleReference(r.nodeId)}/><span>{r.title} · {r.attachment.name}</span></label>)}{!ui.references.length&&<p className={styles.hint}>先将参考图上传到画布，即可在这里批量选择。</p>}</div>
          {!creating&&<button className={styles.button} disabled={ui.chosenActive||ui.busy||!ui.chosenCount} onClick={ui.applyReferences}>添加到所选任务</button>}
        </section>
      </div>
      {creating?<div className={styles.preview}><BatchPromptPreview ui={ui}/></div>:<div className={styles.preview}>
        <div className={styles.section}><h3>本批次任务 · 顺序预览</h3><div className={styles.actions}><button className={styles.button} onClick={ui.selectAll}>全选</button><button className={styles.button} onClick={ui.clearSelection}>清空选择</button><span className={styles.hint}>已选 {ui.chosenCount} 项</span></div></div>
        <div className={styles.previewTabs} role="group" aria-label="批量预览内容"><button aria-pressed={ui.preview==='tasks'} onClick={()=>ui.setPreview('tasks')}>画布任务 {ui.rows.length}</button><button aria-pressed={ui.preview==='import'} onClick={()=>ui.setPreview('import')}>分段预览 {ui.importer.pending?'…':ui.parsed.prompts.length}</button></div>
        {ui.preview==='import'?<BatchPromptPreview ui={ui}/>:<div className={styles.tableWrap}><table><thead><tr><th>选择 / 名称</th><th>提示词 / 检查</th></tr></thead><tbody>{ui.rows.map(row=><tr key={row.id}><td><label className={styles.check}><input aria-label={`选择任务 ${row.title}`} type="checkbox" checked={row.selected} onChange={()=>ui.toggleNode(row.id)}/><button className={styles.link} onClick={()=>ui.locate(row.id)}>{row.title}</button></label></td><td><p className={styles.prompt}>{row.prompt||'尚未填写提示词'}</p><span className={row.issue?styles.error:styles.hint}>{row.issue|| (row.completed?'已有结果，默认跳过':'配置就绪')}</span></td></tr>)}</tbody></table>{!ui.rows.length&&<p className={styles.empty}>本批次没有可生成的视频任务。</p>}</div>}
        {ui.batchInGroup&&ui.batch&&ui.preview==='tasks'&&<section className={styles.queue} aria-label="视频批次进度"><h3>各项进度</h3>
          <ol className={styles.queueList}>{ui.batch.items.map(item=><li key={item.nodeId}><button className={styles.link} onClick={()=>ui.locate(item.nodeId)}>{item.title}</button><span>{item.stopRequested&&item.status!=='cancelled'?'正在结束此项':ui.statusLabels[item.status]}</span>{['doubao_prepare_all','canvas_protocol_batch'].includes(ui.batch?.mode??'')&&!['done','failed','cancelled'].includes(item.status)&&<button className={styles.button} aria-label={`${item.submitted?'结束本站等待':'取消此项'} ${item.title}`} disabled={ui.busy||item.stopRequested} onClick={()=>void ui.control('stop-item',item.nodeId)}>{item.submitted?'结束本站等待':'取消此项'}</button>}{item.message&&<small>{item.message}</small>}{!!item.retries&&<small>已在原节点自动重试 {item.retries} 次</small>}</li>)}</ol>
        </section>}
      </div>}
    </div>
    <footer className={styles.footer}>{ui.failure&&<p role="alert" className={styles.error}>{ui.failure}</p>}{ui.preferenceError&&<p className={styles.error}>{ui.preferenceError}</p>}{ui.message&&<p role="status">{ui.message}</p>}
      {creating?null:ui.confirm?<div className={styles.confirm}><strong>确认提交 {ui.pendingCount} 个视频任务</strong>
        {ui.execution.mode==='doubao_prepare_all'&&<p>全部素材、提示词、参数与原生视频节点核对好后统一发送。请保持对应浏览器和客户端在线。</p>}
        {ui.execution.mode==='doubao_prepare_all'&&<p>{ui.retryTarget>0?`全部核对后同一时刻发送。生成失败或审核不通过的任务会在豆包原节点自动重新生成，不限次数；每项成功后停止该项重试，其余失败项继续按退避时间重试。每次重试都会消耗豆包账号的生成次数，额度用完、登录或验证失效时自动停止。`:'全部核对后同一时刻发送。已关闭自动重试，失败的任务直接记为失败。'}</p>}
        {ui.execution.mode==='canvas_protocol_batch'&&<p>任务在同一连接分别生成并同步进度，每个会话最多提交两次，失败也计入。未开始项保持等待，不自动切换访客增加额度。已开始的任务始终在原会话核对，不自动重做。</p>}
        <p>{ui.estimate}{ui.execution.mode==='canvas_protocol_batch'?'。生成额度由对应会话提供。':'。按任务预占和结算，余额不足时暂停后续派发。'}</p>{ui.execution.issue&&<p className={styles.error}>{ui.execution.issue}</p>}{ui.issues.length>0&&<p className={styles.error}>有 {ui.issues.length} 项需要处理，请查看任务列表。</p>}<div className={styles.actions}><button className={styles.button} onClick={ui.cancelConfirm} disabled={ui.busy}>返回检查</button><button className={styles.primary} onClick={()=>void ui.submit()} disabled={ui.busy||ui.locked||!ui.loaded||!!ui.issues.length||!ui.pendingCount||!!ui.execution.issue}>{ui.busy?'正在保存并提交…':ui.execution.mode==='doubao_prepare_all'?'全部准备后自动发送':'确认提交生成'}</button></div></div>:<div className={styles.submitRow}><label className={styles.check}><input type="checkbox" checked={ui.regenerate} onChange={e=>ui.setRegenerate(e.target.checked)}/>包含已有结果的任务，重新生成</label>{ui.execution.mode==='doubao_prepare_all'&&<label className={styles.retryTarget}><input type="checkbox" checked={ui.retryTarget>0} onChange={e=>ui.setRetryTarget(e.target.checked?1:0)}/>失败自动重试<span className={styles.hint}>每项成功后停止；整批准备完成后一次发送</span></label>}{ui.sendBlocked&&ui.reviewCount>0&&<button className={styles.button} disabled={ui.busy} title="上一批中提交结果待核对的任务；不会重新生成，豆包网页中已提交的生成不受影响" onClick={()=>void ui.endReview()}>结束上一批待核对的 {ui.reviewCount} 项等待</button>}<span className={styles.hint}>{ui.groupActive?'本批次正在处理，可在上方或分组标题栏暂停、继续或取消':ui.sendBlocked?(ui.reviewCount?`上一批有 ${ui.reviewCount} 项提交结果待核对，结束等待后才能发送本批次`:'画布上另一个批次正在处理，完成或取消后才能发送本批次'):ui.estimate}</span><button className={styles.primary} disabled={ui.locked||ui.busy||!ui.loaded||!ui.pendingCount} onClick={ui.review}>检查并提交 {ui.pendingCount} 项</button></div>}
    </footer>
  </section></div>
}
