import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { useNodeSettingsPanel } from '../logic/useNodeSettingsPanel'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/nodeSettings.module.css'

interface NodeSettingsPanelProps {
  flow: FlowController
}

export default function NodeSettingsPanel({ flow }: NodeSettingsPanelProps) {
  const node = flow.settingsNodeView
  if (!node) return null

  return <NodeSettingsPanelContent key={node.id} flow={flow} node={node} />
}

interface NodeSettingsPanelContentProps {
  flow: FlowController
  node: NodeView
}

function NodeSettingsPanelContent({ flow, node }: NodeSettingsPanelContentProps) {
  const editor = useNodeSettingsPanel({
    node,
    onInputCommit: flow.updateInput,
    onInputReset: flow.resetNodeInput,
    onPromptCommit: flow.updateInstr,
  })

  return (
    <div className={styles.overlay} onMouseDown={flow.onOverlayMouseDown} onClick={flow.onSettingsOverlayClick}>
      <aside className={styles.panel} role="dialog" aria-modal="true" aria-label={`编辑任务 ${node.title}`}>
      <header className={styles.head}>
        <span className={styles.icon}>
          <FlowIcon name={node.icon} />
        </span>
        <div className={styles.heading}>
          <span className={styles.eyebrow}>任务编辑器</span>
          <strong>{node.title}</strong>
        </div>
        <span className={styles.status} data-status={node.statusCls}>
          {node.statusText}
        </span>
        <button className={styles.close} aria-label="关闭任务编辑器" onClick={flow.closeNodeSettings}>
          ×
        </button>
      </header>

      <div className={styles.scroll} data-scroll="true">
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <div>
              <h3>基础配置</h3>
              <p>任务名称、提示词与执行模型</p>
            </div>
          </div>

          <label className={styles.field}>
            <span>任务名称</span>
            <input value={node.title} onChange={(e) => flow.updateTitle(node.id, e.target.value)} />
          </label>

          {!node.io && (
            <>
              <div className={styles.field}>
                <span>任务指令</span>
                <div className={styles.instruction} data-empty={!node.hasInstr}>
                  {node.instructionPreview || '尚未配置任务指令'}
                </div>
                <div className={styles.inlineActions}>
                  <button className={styles.secondary} onClick={() => flow.openInstrDialog(node.id)}>
                    {node.hasInstr ? '编辑指令' : '添加指令'}
                    {node.attachCount > 0 && ` · 📎${node.attachCount}`}
                  </button>
                  <button className={styles.secondary} onClick={() => flow.openAiPolishFor(node.id)}>
                    AI 润色
                  </button>
                </div>
              </div>

              <label className={styles.field}>
                <span>{node.role === 'video' ? '本任务提示词' : '提示词'}</span>
                <textarea
                  className={styles.prompt}
                  value={editor.promptDraft}
                  placeholder={
                    node.role === 'video'
                      ? '本任务的提示词(画面/运镜要求),运行时拼在上游提示词之前…'
                      : node.hasInstr
                        ? '可补充这个任务要做什么…'
                        : '该任务要做什么…'
                  }
                  onChange={(e) => editor.updatePromptDraft(e.target.value)}
                  onBlur={editor.commitPrompt}
                />
              </label>

              {node.role === 'video' ? (
                <>
                  <label className={styles.field}>
                    <span>视频模型</span>
                    <select
                      value={node.modelRef}
                      onChange={(e) => flow.updateVideoModelRef(node.id, e.target.value)}
                    >
                      {node.modelRef !== '' &&
                        !flow.videoModels.some((model) => model.ref === node.modelRef) && (
                          <option value={node.modelRef}>{node.modelRef}(旧配置,请重选)</option>
                        )}
                      {flow.videoModels.map((model) => (
                        <option key={model.ref} value={model.ref}>
                          {model.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className={styles.memoryGrid}>
                    <label className={styles.field}>
                      <span>时长(秒)</span>
                      <input
                        type="number"
                        min={0}
                        placeholder="厂商默认"
                        value={node.video.durationSec || ''}
                        onChange={(e) =>
                          flow.updateVideoParams(node.id, { durationSec: Number(e.target.value) || 0 })
                        }
                      />
                    </label>
                    <label className={styles.field}>
                      <span>宽高比</span>
                      <select
                        value={node.video.aspectRatio ?? ''}
                        onChange={(e) => flow.updateVideoParams(node.id, { aspectRatio: e.target.value })}
                      >
                        <option value="">厂商默认</option>
                        <option value="16:9">16:9 横屏</option>
                        <option value="9:16">9:16 竖屏</option>
                        <option value="1:1">1:1 方形</option>
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span>分辨率</span>
                      <select
                        value={node.video.resolution ?? ''}
                        onChange={(e) => flow.updateVideoParams(node.id, { resolution: e.target.value })}
                      >
                        <option value="">厂商默认</option>
                        <option value="480p">480p</option>
                        <option value="720p">720p</option>
                        <option value="1080p">1080p</option>
                      </select>
                    </label>
                  </div>
                  <div className={styles.field}>
                    <div className={styles.instruction}>
                      在提示词里输入 @ 可引用上游图片块的图片作参考,挂音频附件即为参考音频;
                      厂商不支持的参数会被忽略。未配置 Key 的模型走内置模拟(产出占位动图)。
                    </div>
                  </div>
                </>
              ) : (
                <label className={styles.field}>
                  <span>执行模型</span>
                  <select value={node.modelRef} onChange={(e) => flow.updateModel(node.id, e.target.value)}>
                    {node.modelRef === '' && <option value="">选择模型…</option>}
                    {node.modelRef !== '' && !flow.models.some((model) => model.ref === node.modelRef) && (
                      <option value={node.modelRef}>{node.modelRef}(旧配置,请重选)</option>
                    )}
                    {flow.models.map((model) => (
                      <option key={model.ref} value={model.ref}>
                        {model.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className={styles.memoryGrid}>
                <label className={styles.field}>
                  <span>读取记忆</span>
                  <input
                    key={`${node.id}-reads`}
                    defaultValue={node.readsText}
                    placeholder="例:角色卡, 术语表"
                    onBlur={(e) => flow.updateReads(node.id, e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span>写入记忆</span>
                  <input
                    key={`${node.id}-writes`}
                    defaultValue={node.writesText}
                    placeholder="例:分镜大纲"
                    onBlur={(e) => flow.updateWrites(node.id, e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
        </section>

        {node.role === 'image' && (
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <div>
                <h3>图片管理</h3>
                <p>连线后,下游任务在指令 / 提示词 / 输入里输入 @ 即可引用这些图片</p>
              </div>
            </div>
            <div className={styles.imageGrid}>
              {node.imageThumbs.length === 0 && <span className={styles.imageEmpty}>还没有图片</span>}
              {node.imageThumbs.map((t) => (
                <span key={t.assetId} className={styles.imageCell} title={t.name}>
                  <img src={t.thumb} alt={t.name} loading="lazy" />
                  <button
                    className={styles.imageRemove}
                    aria-label={`移除图片 ${t.name}`}
                    onClick={() => flow.removeAttachment(node.id, t.assetId)}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
            <div className={styles.inlineActions}>
              <button className={styles.secondary} onClick={() => flow.pickAttachFilesFor(node.id)}>
                上传图片
              </button>
              <button className={styles.secondary} onClick={() => flow.openAssetPickerFor(node.id)}>
                从资产库选择
              </button>
            </div>
          </section>
        )}

        <section className={`${styles.section} ${styles.inputSection}`}>
          <div className={styles.sectionHead}>
            <div>
              <h3>{node.role === 'video' ? '上游提示词' : '当前输入'}</h3>
              <p>{node.inputSourceText}</p>
            </div>
            <span className={styles.mode} data-mode={editor.inputMode}>
              {editor.inputMode === 'override' ? '已自定义' : '自动跟随上游'}
            </span>
          </div>
          <textarea
            className={styles.inputEditor}
            value={editor.inputDraft}
            placeholder={
              node.role === 'video' ? '暂无上游提示词;连线上游任务后,其输出自动填入' : '当前没有可用输入'
            }
            onChange={(e) => editor.updateInputDraft(e.target.value)}
            onBlur={editor.commitInput}
          />
          <div className={styles.inputFoot}>
            <p>
              {node.role === 'video'
                ? '可直接修改上游产出;编辑后将覆盖为自定义提示词。'
                : '可直接修改上游产出;编辑后将作为本任务的完整输入。'}
            </p>
            <button
              className={styles.textButton}
              title="删除内容里所有空行(只含空白的行)"
              onClick={editor.stripBlankLines}
            >
              去除空行
            </button>
            <button
              className={styles.textButton}
              disabled={editor.inputMode === 'auto'}
              onClick={editor.resetInput}
            >
              {node.role === 'video' ? '恢复自动跟随上游' : '恢复自动输入'}
            </button>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <div>
              <h3>重新运行</h3>
              <p>按需重跑,未选中的任务复用上次输出</p>
            </div>
          </div>
          <div className={styles.runActions}>
            <button
              className={styles.runSingle}
              disabled={!node.canResume}
              onClick={() => flow.rerunOnlyNode(node.id)}
            >
              <b>仅重跑当前任务</b>
              <span>下游保留上次结果</span>
            </button>
            <button
              className={styles.runDownstream}
              disabled={!node.canResume}
              onClick={() => flow.resumeFromNode(node.id)}
            >
              <b>重跑当前及下游</b>
              <span>新结果继续向后传递</span>
            </button>
          </div>
          {!node.canResume && (
            <p className={styles.runHint}>
              {flow.runStatus === 'running' ? '工作流正在运行,完成后可重跑。' : '需要先完成一次运行,才能复用其他任务的输出。'}
            </p>
          )}
        </section>

        {node.output && (
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <div>
                <h3>上次输出</h3>
                <p>共 {node.output.length} 字</p>
              </div>
              <button className={styles.textButton} onClick={flow.toggleOutputExpanded}>
                {flow.outputExpanded ? '收起' : '展开全文'}
              </button>
            </div>
            {node.outputUrl &&
              (node.outputMime.startsWith('video/') ? (
                <video className={styles.mediaOutput} src={node.outputUrl} controls preload="metadata" />
              ) : (
                <img className={styles.mediaOutput} src={node.outputUrl} alt="生成产物" loading="lazy" />
              ))}
            <div className={styles.output} data-expanded={flow.outputExpanded} data-scroll="true">
              {node.output}
            </div>
            <div className={styles.outputActions}>
              <button className={styles.secondary} onClick={() => flow.copyNodeOutput(node.id)}>
                复制
              </button>
              <button className={styles.secondary} onClick={() => flow.saveOutputToWorkspace(node.id)}>
                存工作区
              </button>
              <button className={styles.secondary} onClick={() => flow.saveOutputToAsset(node.id)}>
                存资产库
              </button>
            </div>
          </section>
        )}
      </div>
      </aside>
    </div>
  )
}
