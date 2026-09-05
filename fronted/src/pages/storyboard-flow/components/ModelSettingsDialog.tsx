import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/modelSettings.module.css'

interface ModelSettingsDialogProps {
  flow: FlowController
}

const SOURCE_TEXT: Record<string, string> = { builtin: '内置', platform: '平台', user: '自定义' }

export default function ModelSettingsDialog({ flow }: ModelSettingsDialogProps) {
  if (!flow.modelDlgOpen) return null
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onModelOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="模型设置">
        <div className={styles.head}>
          <h4>模型设置</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.closeModelDialog}>
            ✕
          </button>
        </div>

        <p className={styles.desc}>
          平台模型在根目录 <code>.env</code> 中配置(每家一行 <code>AI_PROVIDER_名字=地址|密钥|模型列表</code>);
          自定义模型填写接口地址与 Key(OpenAI 兼容,或 Claude 的 <code>api.anthropic.com</code>,
          会自动识别协议),保存后即可在任务的模型下拉中选择。
        </p>

        <div className={styles.list}>
          {flow.models.map((m) => (
            <div key={m.ref} className={styles.row}>
              <span className={`${styles.badge} ${m.source === 'user' ? styles.badgeUser : ''}`}>
                {SOURCE_TEXT[m.source] ?? m.source}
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

        <div className={styles.head}>
          <h4>视频模型</h4>
        </div>

        <p className={styles.desc}>
          视频生成块使用的模型。平台配置在根目录 <code>.env</code>
          (每家一行 <code>VIDEO_PROVIDER_名字=协议|地址|密钥|模型列表</code>);
          自定义时选择厂商协议并填写地址与 Key,未配置 Key 时走内置模拟(产出占位动图)。
        </p>

        <div className={styles.list}>
          {flow.videoModels.map((m) => (
            <div key={m.ref} className={styles.row}>
              <span className={`${styles.badge} ${m.source === 'user' ? styles.badgeUser : ''}`}>
                {SOURCE_TEXT[m.source] ?? m.source}
              </span>
              <span className={styles.rowMain}>
                <b>{m.name}</b>
                {m.source !== 'builtin' && (
                  <small>
                    {m.protocol}
                    {m.model ? ` · ${m.model}` : ''}
                    {m.base ? ` · ${m.base}` : ''}
                    {m.keyMasked ? ` · ${m.keyMasked}` : m.source === 'user' ? ' · 未配置 Key(走模拟)' : ''}
                  </small>
                )}
              </span>
              {m.source === 'user' && m.id && (
                <span className={styles.rowBtns}>
                  <button className={styles.rowBtn} onClick={() => flow.startEditVideoModel(m)}>
                    编辑
                  </button>
                  <button
                    className={`${styles.rowBtn} ${styles.danger}`}
                    onClick={() => flow.deleteUserVideoModel(m.id as string)}
                  >
                    删除
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>

        <div className={styles.form}>
          <div className={styles.formTitle}>
            {flow.videoModelForm.id ? `编辑视频模型(${flow.videoModelForm.name})` : '添加自定义视频模型'}
          </div>
          <div className={styles.grid}>
            <input
              className={styles.input}
              placeholder="名称(如 我的可灵)"
              value={flow.videoModelForm.name}
              onChange={(e) => flow.setVideoModelFormField('name', e.target.value)}
            />
            <select
              className={styles.input}
              value={flow.videoModelForm.protocol}
              onChange={(e) => flow.setVideoModelFormField('protocol', e.target.value)}
            >
              <option value="">厂商协议…</option>
              {flow.videoProtocols.map((p) => (
                <option key={p} value={p}>
                  {p === 'mock' ? 'mock(内置模拟)' : p}
                </option>
              ))}
            </select>
            <input
              className={styles.input}
              placeholder="模型 ID(如 kling-v1-6)"
              value={flow.videoModelForm.model}
              onChange={(e) => flow.setVideoModelFormField('model', e.target.value)}
            />
            <input
              className={styles.input}
              placeholder="接口地址(HTTPS;mock 协议可留空)"
              value={flow.videoModelForm.base}
              onChange={(e) => flow.setVideoModelFormField('base', e.target.value)}
            />
            <input
              className={`${styles.input} ${styles.wide}`}
              type="password"
              placeholder={flow.videoModelForm.id ? 'API Key(留空保持不变)' : 'API Key(留空则该模型走内置模拟)'}
              value={flow.videoModelForm.key}
              onChange={(e) => flow.setVideoModelFormField('key', e.target.value)}
            />
          </div>
          <div className={styles.btns}>
            {flow.videoModelForm.id && (
              <button className={styles.btn} onClick={flow.resetVideoModelForm}>
                取消编辑
              </button>
            )}
            <span className={styles.flex} />
            <button className={`${styles.btn} ${styles.primary}`} onClick={flow.submitVideoModelForm}>
              {flow.videoModelForm.id ? '保存修改' : '添加视频模型'}
            </button>
          </div>
        </div>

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
