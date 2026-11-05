import type { VideoApiController } from '../logic/useVideoApi'
import VideoApiDialog from './VideoApiDialog'
import RouteUpstream from '../../../../components/RouteUpstream'
import styles from '../styles/videoApi.module.css'

interface Props { ui: VideoApiController }

export default function ModelMappingDialog({ ui }: Props) {
  return ui.mapping ? <VideoApiDialog title={ui.mapping.editing ? '编辑模型映射' : '添加模型映射'} busy={ui.busy} onClose={ui.closeModal}>
    <form onSubmit={ui.saveMapping}>
      <fieldset className={styles.formBody} disabled={ui.busy}>
        <label>固定模型 ID
          <input autoFocus={!ui.mapping.editing} required maxLength={100} autoComplete="off" disabled={ui.mapping.editing} placeholder="例如 seedance-2.0-fast" value={ui.mapping.id} onChange={event => ui.changeMapping('id', event.target.value)} />
          <small>调用方填写在 model 中，创建后不能修改；更换上游时保留此 ID。</small>
        </label>
        <label>展示名称
          <input required maxLength={100} autoFocus={ui.mapping.editing} value={ui.mapping.name} onChange={event => ui.changeMapping('name', event.target.value)} placeholder="例如 Seedance 2.0 Fast" />
        </label>
        <label>映射到 Seedance 分组
          <select required value={ui.mapping.routeRef} onChange={event => ui.changeMapping('routeRef', event.target.value)}>
            <option value="" disabled>请选择已发布的 Seedance 分组</option>
            {ui.mappingUnavailable && <option value={ui.mapping.routeRef} disabled>原分组当前不可用</option>}
            {ui.routes.map(route => <option key={route.ref} value={route.ref}>{route.name} · {route.model}</option>)}
          </select>
          <small>可在“管理分组”调整服务商。此处修改映射后，调用方仍使用原模型 ID。</small>
        </label>
        {!ui.routes.length && <p className={styles.warning}>暂无可选分组，请先在“管理分组”发布 Seedance 视频模型。</p>}
        {ui.mappingUnavailable && <p className={styles.warning}>原分组已停用或不可用，请选择一个可用分组后保存。</p>}
        {ui.selectedRoute && <RouteUpstream key={ui.selectedRoute.ref} kind="video" model={ui.selectedRoute.model} />}
        {!!ui.capabilities.length && <section className={styles.capabilities} aria-label="当前模型能力">
          <h3>当前分组的参数能力</h3>
          <p>每项为一组完整参数范围；同一模式有多项时，请选择其中一组，不要混用不同组的上限。</p>
          {ui.capabilities.map(mode => <article key={mode.id}>
            <strong>{mode.name}</strong>
            <p>{mode.duration} · {mode.resolution}</p>
            <p>{mode.references} · {mode.prompt}</p>
          </article>)}
        </section>}
        <label className={styles.checkbox}><input type="checkbox" checked={ui.mapping.enabled} onChange={event => ui.setMappingEnabled(event.target.checked)} />启用此 API 模型</label>
        <p className={styles.help}>统一调用字段保持不变；各模型支持的时长、清晰度和参考素材数量，以 GET /v1/models 返回为准。</p>
        {ui.formError && <p className={styles.error} role="alert">{ui.formError}</p>}
      </fieldset>
      <footer className={styles.dialogFooter}>
        <button type="button" onClick={ui.closeModal} disabled={ui.busy}>取消</button>
        <button type="submit" className={styles.primary} disabled={ui.busy || !ui.mapping.routeRef || ui.mappingUnavailable}>{ui.busy ? '保存中…' : '保存映射'}</button>
      </footer>
    </form>
  </VideoApiDialog> : null
}
