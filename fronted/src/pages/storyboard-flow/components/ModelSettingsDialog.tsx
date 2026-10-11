import type { FlowController } from '../logic/useStoryboardFlow'
import { MODEL_SOURCE_TEXT, H3_PROTOCOL, H3_WORKFLOW, videoProtocolLabel } from '../logic/videoModels'
import styles from '../styles/modelSettings.module.css'

interface ModelSettingsDialogProps {
  flow: FlowController
}

export default function ModelSettingsDialog({ flow }: ModelSettingsDialogProps) {
  if (!flow.modelDlgOpen) return null
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onModelOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="模型设置" onKeyDown={flow.onModelDialogKeyDown}>
        <div className={styles.head}>
          <h4>{flow.videoModelTargetId ? '配置当前视频块' : '模型设置'}</h4>
          <button className={styles.close} aria-label="关闭" autoFocus onClick={flow.closeModelDialog}>
            ✕
          </button>
        </div>

        {!flow.videoModelTargetId && <>
        <p className={styles.desc}>
          平台模型在根目录 <code>.env</code> 中配置(每家一行 <code>AI_PROVIDER_名字=地址|密钥|模型列表</code>);
          自定义模型填写接口地址与 Key(OpenAI 兼容,或 Claude 的 <code>api.anthropic.com</code>,
          会自动识别协议),保存后即可在任务的模型下拉中选择。
        </p>

        <div className={styles.list}>
          {flow.models.map((m) => (
            <div key={m.ref} className={styles.row}>
              <span className={`${styles.badge} ${m.source === 'user' ? styles.badgeUser : ''}`}>
                {MODEL_SOURCE_TEXT[m.source] ?? m.source}
              </span>
              <span className={styles.rowMain}>
                <b>{m.name}</b>
                {m.source !== 'builtin' && (
                  <small>
                    {m.model}
                    {m.base ? ` · ${m.base}` : ''}
                    {m.keyMasked ? ` · ${m.keyMasked}` : m.source === 'user' ? ' · 未配置 Key(走模拟)' : ''}
                  </small>
                )}
              </span>
              {m.source === 'user' && m.id && (
                <span className={styles.rowBtns}>
                  <button className={styles.rowBtn} onClick={() => flow.startEditModel(m)}>
                    编辑
                  </button>
                  <button
                    className={`${styles.rowBtn} ${styles.danger}`}
                    onClick={() => flow.deleteUserModel(m.id as string)}
                  >
                    删除
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>

        <div className={styles.form}>
          <div className={styles.formTitle}>{flow.modelForm.id ? `编辑模型(${flow.modelForm.name})` : '添加自定义模型'}</div>
          <div className={styles.grid}>
            <input
              className={styles.input}
              placeholder="名称(如 我的 Kimi)"
              value={flow.modelForm.name}
              onChange={(e) => flow.setModelFormField('name', e.target.value)}
            />
            <input
              className={styles.input}
              placeholder="模型 ID(如 moonshot-v1-8k)"
              value={flow.modelForm.model}
              onChange={(e) => flow.setModelFormField('model', e.target.value)}
            />
            <input
              className={`${styles.input} ${styles.wide}`}
              placeholder="接口地址(如 https://api.moonshot.cn/v1 或 https://api.anthropic.com)"
              value={flow.modelForm.base}
              onChange={(e) => flow.setModelFormField('base', e.target.value)}
            />
            <input
              className={`${styles.input} ${styles.wide}`}
              type="password"
              placeholder={flow.modelForm.id ? 'API Key(留空保持不变)' : 'API Key(留空则该模型走内置模拟)'}
              value={flow.modelForm.key}
              onChange={(e) => flow.setModelFormField('key', e.target.value)}
            />
          </div>
          <div className={styles.btns}>
            {flow.modelForm.id && (
              <button className={styles.btn} onClick={flow.resetModelForm}>
                取消编辑
              </button>
            )}
            <span className={styles.flex} />
            <button className={`${styles.btn} ${styles.primary}`} onClick={flow.submitModelForm}>
              {flow.modelForm.id ? '保存修改' : '添加模型'}
            </button>
          </div>
        </div>

        </>}

        <div className={styles.head}>
          <h4>视频模型</h4>
        </div>

        <p className={styles.desc}>
          平台模型使用根目录 <code>.env</code> 中的系统配置，密钥由后端读取，不会下发浏览器。
          直接选择已有模型即可，无需再次填写 Token。
        </p>
        {flow.videoModelDialog.hasSystemModel && <p className={styles.systemNotice}>系统视频模型已配置，请点击「使用系统模型」，无需填写 Token。</p>}
        {!flow.videoModelDialog.hasSystemModel && <p className={styles.desc}>系统真实视频模型尚未就绪，可由管理员在根目录 .env 配置并重启后端，或选择下方已有自定义模型。配置完整不代表已验证余额或 Token 有效性。</p>}
        {!flow.videoModelTargetId && <label className={styles.field}>
          <span>应用到视频块</span>
          <select className={styles.input} value={flow.videoModelDialog.targetId} onChange={(e) => flow.setVideoModelBindingNodeId(e.target.value)} disabled={flow.videoModelSaving}>
            <option value="">请选择画布中的视频块</option>
            {flow.videoModelDialog.targets.map((node) => <option key={node.id} value={node.id}>{node.title} · {node.id}</option>)}
          </select>
        </label>}
        {!flow.videoModelDialog.targetId && <p className={styles.desc}>选择要应用的视频块后即可绑定。也可以关闭此窗口，在视频块编辑器的「视频模型」下拉中选择平台模型。</p>}
        <p className={styles.desc}>选择或保存模型只更新配置，不会自动发起付费生成。</p>

        <div className={styles.list}>
          {flow.videoModelDialog.models.map((m) => (
            <div key={m.ref} className={styles.row}>
              <span className={`${styles.badge} ${m.source === 'user' ? styles.badgeUser : ''}`}>
                {MODEL_SOURCE_TEXT[m.source] ?? m.source}
              </span>
              <span className={styles.rowMain}>
                <b>{m.name}</b>
                {m.source !== 'builtin' && (
                  <small>
                    {videoProtocolLabel(m.protocol)}
                    {m.model ? ` · ${m.model}` : ''}
                    {m.base ? ` · ${m.base}` : ''}
                    {m.keyMasked ? ` · ${m.keyMasked}` : m.source === 'user' && m.protocol !== 'mock' ? ' · 未配置 Key（不可生成）' : ''}
                  </small>
                )}
                {m.credentialNotice && <small className={styles.credentialNotice}>{m.credentialNotice}</small>}
                {m.ready === false && <small title={m.configError}>{m.configError}</small>}
              </span>
              <span className={styles.rowBtns}>
                <button className={`${styles.rowBtn} ${styles.primary}`} disabled={!m.canUse || flow.videoModelSaving} onClick={() => flow.useExistingVideoModel(m.ref)}>
                  {m.selected ? '已选择 · 保存绑定' : m.useLabel}
                </button>
                {m.source === 'user' && m.id && <>
                  <button className={styles.rowBtn} disabled={flow.videoModelSaving} onClick={() => flow.startEditVideoModel(m)}>
                    编辑
                  </button>
                  <button
                    className={`${styles.rowBtn} ${styles.danger}`}
                    disabled={flow.videoModelSaving}
                    onClick={() => flow.deleteUserVideoModel(m.id as string)}
                  >
                    删除
                  </button>
                </>}
              </span>
            </div>
          ))}
        </div>

        {!flow.videoModelFormOpen && <div className={styles.btns}>
          <button className={styles.btn} disabled={flow.videoModelSaving} onClick={flow.startAddVideoModel}>添加自定义视频模型（使用自己的 Token）</button>
        </div>}
        {flow.videoModelFormOpen && <div className={styles.form}>
          <div className={styles.formTitle}>
            {flow.videoModelForm.id ? `编辑视频模型(${flow.videoModelForm.name})` : '添加自定义视频模型'}
          </div>
          <p className={styles.desc}>此表单仅用于自己的账号或接口，不是使用系统模型的必填步骤。系统密钥不会复制到自定义地址；若已有系统模型，请直接在上方选择使用。</p>
          <div className={styles.grid}>
            <label className={styles.field}>
              <span>模型名称</span>
            <input
              className={styles.input}
              placeholder="名称(如 MiniMax H3)"
              value={flow.videoModelForm.name}
              onChange={(e) => flow.setVideoModelFormField('name', e.target.value)}
            />
            </label>
            <label className={styles.field}>
              <span>接口协议</span>
            <select
              className={styles.input}
              value={flow.videoModelForm.protocol}
              onChange={(e) => flow.setVideoModelFormField('protocol', e.target.value)}
            >
              <option value="">厂商协议…</option>
              {flow.videoProtocols.map((p) => (
                <option key={p} value={p}>
                  {videoProtocolLabel(p)}
                </option>
              ))}
            </select>
            </label>
            <label className={`${styles.field} ${styles.wide}`}>
              <span>模型 ID / AutoDL 工作流 ID</span>
            <input
              className={styles.input}
              placeholder="模型 ID（H3 填 AutoDL 工作流 ID）"
              value={flow.videoModelForm.model}
              onChange={(e) => flow.setVideoModelFormField('model', e.target.value)}
            />
            </label>
            <label className={`${styles.field} ${styles.wide}`}>
              <span>基础 API 地址</span>
            <input
              className={styles.input}
              placeholder="接口地址（HTTPS）"
              value={flow.videoModelForm.base}
              onChange={(e) => flow.setVideoModelFormField('base', e.target.value)}
            />
            </label>
            <label className={`${styles.field} ${styles.wide}`}>
              <span>API Token（AutoDL 请选择 ComfyUI 分组）</span>
            <input
              className={`${styles.input} ${styles.wide}`}
              type="password"
              autoComplete="new-password"
              placeholder={flow.videoModelForm.id ? 'API Key(留空保持不变)' : 'API Key（H3 使用 ComfyUI 分组 Token）'}
              value={flow.videoModelForm.key}
              onChange={(e) => flow.setVideoModelFormField('key', e.target.value)}
            />
            </label>
          </div>
          {flow.videoModelForm.protocol === H3_PROTOCOL && (
            <p className={styles.desc}>
              支持文生视频、全模态（多图参考）、首尾帧；默认工作流 <code>{H3_WORKFLOW}</code>，绑定后可在视频块中切换模式。
              地址填写 AutoDL 站点根地址；Token 原样填写，不添加 Bearer 前缀。
              <a href="https://autodl.art/docs/comfyui_api/" target="_blank" rel="noreferrer">API 文档</a>
            </p>
          )}
          <div className={styles.btns}>
            <button className={styles.btn} disabled={flow.videoModelSaving} onClick={flow.resetVideoModelForm}>
              {flow.videoModelForm.id ? '取消编辑' : '取消添加'}
            </button>
            <span className={styles.flex} />
            <button className={`${styles.btn} ${styles.primary}`} onClick={flow.submitVideoModelForm} disabled={flow.videoModelSaving}>
              {flow.videoModelSaving ? '保存中…' : flow.videoModelTargetId ? '保存并绑定视频块' : flow.videoModelForm.id ? '保存修改' : '添加视频模型'}
            </button>
          </div>
        </div>}

        <div className={styles.foot}>
          <span className={styles.flex} />
          <button className={styles.btn} onClick={flow.closeModelDialog}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
