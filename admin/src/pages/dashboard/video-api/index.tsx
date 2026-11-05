import ConfirmDialog from '../../../components/ConfirmDialog'
import ApiKeyDialog from './components/ApiKeyDialog'
import ModelMappingDialog from './components/ModelMappingDialog'
import RouteUpstreamDialog from './components/RouteUpstreamDialog'
import { useVideoApi } from './logic/useVideoApi'
import styles from './styles/videoApi.module.css'

export default function VideoApiPage() {
  const ui = useVideoApi()
  return <><section className={styles.page}>
    <header className={styles.header}>
      <div><small>DEVELOPER ACCESS</small><h1>开放 API</h1><p>为外部应用提供稳定的 Seedance 模型 ID 与统一的视频生成接口。</p></div>
      <div className={styles.actions}><a className={styles.docLink} href="/#/docs?topic=public-api" target="_blank" rel="noreferrer">接入指南 ↗</a><a className={styles.docLink} href="/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI ↗</a><button onClick={ui.refresh} disabled={ui.loading || ui.busy}>{ui.loading ? '读取中…' : '刷新'}</button></div>
    </header>
    <section className={styles.intro}>
      <div><span className={styles.eyebrow}>API BASE URL</span><code>{ui.endpoint}</code><p>调用方使用本站模型 ID。你可以更换映射分组或调整上游服务商，调用地址与请求字段保持不变。</p></div>
      <div className={styles.endpointList}>
        <span><b>GET</b><code>/v1/models</code><small>模型与能力</small></span>
        <span><b>POST</b><code>/v1/videos</code><small>创建视频任务</small></span>
        <span><b>POST</b><code>/v1/uploads</code><small>上传参考素材</small></span>
        <span><b>GET</b><code>/v1/videos/&#123;id&#125;</code><small>查询任务</small></span>
      </div>
    </section>
    {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
    {ui.notice && <p className={styles.success} role="status">{ui.notice}</p>}
    <section className={styles.panel} aria-labelledby="video-api-models">
      <header className={styles.panelHeader}>
        <div><h2 id="video-api-models">模型映射 <span>{ui.models.length}</span></h2><p>固定公开 ID，按需调整服务商分组。停用后保留映射，避免误用旧 ID。</p></div>
        <div className={styles.actions}>
          <button onClick={ui.sync} disabled={ui.loading || ui.busy}>同步已有 Seedance 分组</button>
          <button className={styles.primary} onClick={() => ui.editMapping()} disabled={ui.loading || ui.busy}>添加映射</button>
        </div>
      </header>
      {ui.loading && !ui.models.length ? <p className={styles.empty}>正在读取模型映射…</p> : !ui.models.length ? <p className={styles.empty}>尚未创建公开模型。同步已有 Seedance 分组，或手动添加一个稳定模型 ID。</p> : <div className={styles.tableScroll}>
        <table><thead><tr><th>公开模型</th><th>映射分组</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead>
          <tbody>{ui.models.map(model => <tr key={model.id}>
            <td><strong>{model.name}</strong><code>{model.id}</code></td>
            <td><strong>{model.routeName}</strong><small>{model.upstreamModel}</small>{model.ready ? <button className={styles.upstreamButton} onClick={() => ui.openUpstream(model)} disabled={ui.busy || ui.loading} aria-label={`查看上游与价格 ${model.id}`}>查看上游与价格</button> : <small className={styles.unavailable}>请检查管理分组是否已启用</small>}</td>
            <td><span className={styles.status} data-state={!model.enabled ? 'disabled' : model.ready ? 'active' : 'unavailable'}>{model.status}</span></td>
            <td><time>{model.updated}</time></td>
            <td><div className={styles.actions}><button onClick={() => ui.editMapping(model)} disabled={ui.busy || ui.loading} aria-label={`编辑映射 ${model.id}`}>编辑</button><button onClick={() => ui.toggleModel(model)} disabled={ui.busy || ui.loading || (!model.enabled && !model.ready)} aria-label={`${model.enabled ? '停用' : '启用'}映射 ${model.id}`}>{model.enabled ? '停用' : '启用'}</button></div></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <footer className={styles.panelNote}>同步只添加新映射，不覆盖你已设置的 ID、名称或分组。各型号的参数范围可在编辑窗口和模型接口中查看。</footer>
    </section>
    <section className={styles.panel} aria-labelledby="video-api-keys">
      <header className={styles.panelHeader}>
        <div><h2 id="video-api-keys">API 密钥 <span>{ui.activeCount} 个有效</span></h2><p>每个密钥绑定一个站内用户，调用计入该用户的余额与使用记录。</p></div>
        <button className={styles.primary} onClick={ui.openKeyForm} disabled={ui.loading || ui.busy}>创建密钥</button>
      </header>
      {ui.loading && !ui.keys.length ? <p className={styles.empty}>正在读取 API 密钥…</p> : !ui.keys.length ? <p className={styles.empty}>尚未创建密钥。为调用方选择所属用户后，即可创建独立的 API Key。</p> : <div className={styles.tableScroll}>
        <table><thead><tr><th>名称 / 密钥前缀</th><th>所属用户</th><th>创建时间</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>{ui.keys.map(key => <tr key={key.id}>
            <td><strong>{key.name}</strong><code>{key.masked}</code></td><td>#{key.userId}</td><td><time>{key.created}</time></td>
            <td><span className={styles.status} data-state={key.revokedAt ? 'disabled' : 'active'}>{key.revokedAt ? '已撤销' : '有效'}</span>{key.revoked && <small>{key.revoked}</small>}</td>
            <td><button className={styles.danger} disabled={!!key.revokedAt || ui.busy || ui.loading} onClick={() => ui.requestRevoke(key)} aria-label={`撤销密钥 ${key.name}`}>撤销</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
    <details className={styles.guide}>
      <summary>快速调用示例</summary>
      <p>把密钥存入调用端环境变量 VIDEO_API_KEY；model 使用上方的固定模型 ID。每个新任务使用独立的幂等键，同一任务重试复用原键。</p>
      <pre><code>{ui.sample}</code></pre>
      <p>创建后保存任务 ID，定时 GET /v1/videos/&#123;id&#125; 查询；完成后通过 GET /v1/videos/&#123;id&#125;/content 获取成片。参考素材统一放在 media 数组中，type 使用 reference_image / reference_video / reference_audio / first_frame / last_frame；每项提供公网 HTTPS 的 url，或把 /v1/uploads 返回的 id 填入 file_id。</p>
    </details>
    <ModelMappingDialog ui={ui} />
    <RouteUpstreamDialog ui={ui} />
    <ApiKeyDialog ui={ui} />
  </section>
  {ui.revokeTarget && <ConfirmDialog title="撤销 API 密钥" body={ui.revokeBody} confirmText="确认撤销" danger busy={ui.busy} onCancel={ui.cancelRevoke} onConfirm={ui.confirmRevoke} />}
  </>
}
