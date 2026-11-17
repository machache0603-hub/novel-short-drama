import ConfirmDialog from '../../../components/ConfirmDialog'
import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import { usePermissions } from '../../../hooks/usePermissions'
import ui from '../../../styles/ui.module.css'
import ApiKeyDialog from './components/ApiKeyDialog'
import ModelMappingDialog from './components/ModelMappingDialog'
import RouteUpstreamDialog from './components/RouteUpstreamDialog'
import { useVideoApi } from './logic/useVideoApi'
import { mappingTone } from './logic/videoApiView'
import styles from './styles/videoApi.module.css'
import { billingHref } from '../../../utils/billingLinks'

export default function VideoApiPage() {
  const view = useVideoApi()
  const { can } = usePermissions()
  return <><section className={styles.page}>
    <PageHeader
      eyebrow="模型与渠道"
      title="开放 API"
      description="为外部应用提供稳定的 Seedance 模型 ID 与统一的视频生成接口。"
      actions={<>
        <a className={ui.btn} href="/#/docs?topic=public-api" target="_blank" rel="noreferrer">接入指南<Icon name="external" size={13} /></a>
        <a className={ui.btn} href="/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI<Icon name="external" size={13} /></a>
        <button type="button" className={ui.btn} onClick={view.refresh} disabled={view.loading || view.busy}><Icon name="refresh" size={15} />{view.loading ? '读取中…' : '刷新'}</button>
      </>}
    />
    <section className={styles.intro} aria-label="接口地址">
      <div><span className={styles.eyebrow}>API BASE URL</span><code>{view.endpoint}</code><p>调用方使用本站模型 ID。你可以更换映射分组或调整上游服务商，调用地址与请求字段保持不变。</p></div>
      <div className={styles.endpointList}>
        <span><b>GET</b><code>/v1/models</code><small>模型与能力</small></span>
        <span><b>POST</b><code>/v1/videos</code><small>创建视频任务</small></span>
        <span><b>POST</b><code>/v1/uploads</code><small>上传参考素材</small></span>
        <span><b>GET</b><code>/v1/videos/&#123;id&#125;</code><small>查询任务</small></span>
      </div>
    </section>
    {view.error && <ErrorBanner message={view.error} onRetry={view.refresh} retrying={view.loading} />}
    {view.notice && <p className={ui.success} role="status">{view.notice}</p>}

    <SectionCard
      labelledBy="video-api-models"
      title={<>模型映射<span className={styles.count}>{view.models.length}</span></>}
      description="固定公开 ID，按需调整服务商分组。停用后保留映射，避免误用旧 ID。"
      actions={<>
        <button type="button" className={ui.btn} onClick={view.sync} disabled={view.loading || view.busy || !can('openapi.mappings')}>同步已有 Seedance 分组</button>
        <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={() => view.editMapping()} disabled={view.loading || view.busy || !can('openapi.mappings')}><Icon name="plus" size={14} />添加映射</button>
      </>}
      footer={<span>同步只添加新映射，不覆盖你已设置的 ID、名称或分组。各型号的参数范围可在编辑窗口和模型接口中查看。</span>}
      flush
    >
      <DataTable
        label="模型映射（可横向滚动）"
        fit
        state={!view.models.length && (view.loading
          ? <EmptyState kind="loading" title="正在读取模型映射…" compact />
          : <EmptyState title="尚未创建公开模型" description="同步已有 Seedance 分组，或手动添加一个稳定模型 ID。" compact />)}
      >
        <table className={styles.table}><thead><tr><th>公开模型</th><th>映射分组</th><th>状态</th><th>更新时间</th><th data-sticky="end">操作</th></tr></thead>
          <tbody>{view.models.map(model => <tr key={model.id}>
            <td><strong>{model.name}</strong><code>{model.id}</code><small title={model.priceDescription?.detail}>{model.priceDescription?.label ?? '未提供价格说明'}</small><a className={ui.linkButton} href={billingHref({ subject: model.routeRef, scope: 'retail' })}>查看对应分组售价</a></td>
            <td><strong>{model.routeName}</strong><small>{model.upstreamModel}</small>{model.ready ? <button type="button" className={styles.upstreamButton} onClick={() => view.openUpstream(model)} disabled={view.busy || view.loading} aria-label={`查看上游与价格 ${model.id}`}>查看上游与价格</button> : <small className={styles.unavailable}>请检查模型分组是否已启用</small>}</td>
            <td><StatusPill tone={mappingTone(model)}>{model.status}</StatusPill></td>
            <td><time>{model.updated}</time></td>
            <td data-sticky="end"><div className={styles.rowActions}><button type="button" className={`${ui.btn} ${ui.sm}`} onClick={() => view.editMapping(model)} disabled={view.busy || view.loading || !can('openapi.mappings')} aria-label={`编辑映射 ${model.id}`}>编辑</button><button type="button" className={`${ui.btn} ${ui.sm}`} onClick={() => view.toggleModel(model)} disabled={view.busy || view.loading || (!model.enabled && !model.ready) || !can('openapi.mappings')} aria-label={`${model.enabled ? '停用' : '启用'}映射 ${model.id}`}>{model.enabled ? '停用' : '启用'}</button></div></td>
          </tr>)}</tbody>
        </table>
      </DataTable>
    </SectionCard>

    <SectionCard
      labelledBy="video-api-keys"
      title={<>API 密钥<span className={styles.count}>{view.activeCount} 个有效</span></>}
      description="每个密钥绑定一个站内用户，调用计入该用户的余额与使用记录。"
      actions={<button type="button" className={`${ui.btn} ${ui.primary}`} onClick={view.openKeyForm} disabled={view.loading || view.busy || !can('openapi.keys.create')}><Icon name="plus" size={14} />创建密钥</button>}
      flush
    >
      <DataTable
        label="API 密钥（可横向滚动）"
        fit
        state={!view.keys.length && (view.loading
          ? <EmptyState kind="loading" title="正在读取 API 密钥…" compact />
          : <EmptyState title="尚未创建密钥" description="为调用方选择所属用户后，即可创建独立的 API Key。" compact />)}
      >
        <table className={styles.table}><thead><tr><th>名称 / 密钥前缀</th><th>所属用户</th><th>创建时间</th><th>状态</th><th data-sticky="end">操作</th></tr></thead>
          <tbody>{view.keys.map(key => <tr key={key.id}>
            <td><strong>{key.name}</strong><code>{key.masked}</code></td><td>#{key.userId}</td><td><time>{key.created}</time></td>
            <td><StatusPill tone={key.revokedAt ? 'neutral' : 'success'}>{key.revokedAt ? '已撤销' : '有效'}</StatusPill>{key.revoked && <small>{key.revoked}</small>}</td>
            <td data-sticky="end"><button type="button" className={`${ui.btn} ${ui.sm} ${ui.danger}`} disabled={!!key.revokedAt || view.busy || view.loading || !can('openapi.keys.revoke')} onClick={() => view.requestRevoke(key)} aria-label={`撤销密钥 ${key.name}`}>撤销</button></td>
          </tr>)}</tbody>
        </table>
      </DataTable>
    </SectionCard>

    <details className={styles.guide}>
      <summary>快速调用示例</summary>
      <p>把密钥存入调用端环境变量 VIDEO_API_KEY；model 使用上方的固定模型 ID。每个新任务使用独立的幂等键，同一任务重试复用原键。</p>
      <pre><code>{view.sample}</code></pre>
      <p>创建后保存任务 ID，定时 GET /v1/videos/&#123;id&#125; 查询；完成后通过 GET /v1/videos/&#123;id&#125;/content 获取成片。参考素材统一放在 media 数组中，type 使用 reference_image / reference_video / reference_audio / first_frame / last_frame；每项提供公网 HTTPS 的 url，或把 /v1/uploads 返回的 id 填入 file_id。</p>
    </details>
    <ModelMappingDialog ui={view} />
    <RouteUpstreamDialog ui={view} />
    <ApiKeyDialog ui={view} />
  </section>
  {view.revokeTarget && <ConfirmDialog title="撤销 API 密钥" body={view.revokeBody} confirmText="确认撤销" danger busy={view.busy} onCancel={view.cancelRevoke} onConfirm={view.confirmRevoke} />}
  </>
}
