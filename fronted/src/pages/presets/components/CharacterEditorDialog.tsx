import type { PresetsController } from '../logic/usePresets'
import { useCharacterEditorDescription } from '../logic/useCharacterEditorDescription'
import { KIND_EDITOR_COPY, KIND_LABELS, KIND_ORDER } from '../logic/types'
import styles from '../styles/characters.module.css'
import { imagePreviewUrl, mediaPosterUrl } from '../../../utils/mediaPreview'
import LazyMedia from '../../../components/LazyMedia'

interface Props {
  p: PresetsController
}

interface EditorProps extends Props {
  d: NonNullable<PresetsController['detailView']>
}

// 角色编辑弹窗:左侧基础资料、中间描述编辑、右侧形象媒体。
function CharacterEditorContent({ p, d }: EditorProps) {
  const copy = KIND_EDITOR_COPY[d.kind]
  const description = useCharacterEditorDescription(d.description, p.commitDescription)

  return (
    <>
      <div className={styles.edOverlay} onClick={(e) => e.target === e.currentTarget && p.closeCharEditor()}>
        <section
          className={styles.edModal}
          role="dialog"
          aria-modal="true"
          aria-label={`编辑${copy.noun} ${d.name}`}
          onPaste={p.onEditorPaste}
        >
          <div className={styles.dHead}>
            <span className={styles.dAva}>{d.initial}</span>
            <div>
              <input
                className={styles.nameInput}
                defaultValue={d.name}
                maxLength={40}
                aria-label={copy.nameLabel}
                onBlur={(e) => p.commitName(e.target.value)}
              />
              <div className={styles.dSub}>更新于 {d.updatedText} · 修改后自动保存 · 工作流里 @{d.name} 可引用</div>
            </div>
            <button className={styles.edClose} aria-label="关闭" onClick={p.closeCharEditor}>
              ✕
            </button>
          </div>

          <div className={styles.edScroll}>
            <div className={`${styles.card} ${styles.editorColumn} ${styles.basicCard}`}>
              <div className={styles.cHead}>
                <b>基本信息</b>
                <span>名字与别名都会成为 @ 引用的检索词</span>
              </div>
              <label className={styles.field}>
                <span>作品分类</span>
                <select
                  className={styles.collectionSelect}
                  value={d.collection}
                  onChange={(e) => p.changeCharacterCollection(e.target.value)}
                >
                  <option value="">未分类</option>
                  {p.allCharacterCollections.map((collection) => (
                    <option key={collection} value={collection}>{collection}</option>
                  ))}
                </select>
              </label>
              <div className={styles.field}>
                <span>资料类型</span>
                <div className={styles.kindPick} role="group" aria-label="资料类型">
                  {KIND_ORDER.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className={d.kind === kind ? styles.kindOn : styles.kindBtn}
                      onClick={() => p.changeCharacterKind(kind)}
                    >
                      {KIND_LABELS[kind]}
                    </button>
                  ))}
                </div>
              </div>
              <label className={styles.field}>
                <span>别名（回车添加，可多个）</span>
                <div className={styles.aliasBox}>
                  {d.aliases.map((alias) => (
                    <span key={alias} className={styles.alias}>
                      {alias}
                      <button aria-label={`删除别名 ${alias}`} onClick={() => p.removeAlias(alias)}>
                        ✕
                      </button>
                    </span>
                  ))}
                  <input
                    value={p.aliasDraft}
                    maxLength={24}
                    placeholder="输入别名后回车…"
                    onChange={(e) => p.setAliasDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && p.addAlias()}
                    onBlur={p.addAlias}
                  />
                </div>
              </label>
            </div>

            <div className={`${styles.card} ${styles.editorColumn} ${styles.descriptionCard}`}>
              <div className={styles.cHead}>
                <b>{copy.noun}描述</b>
                <span>@ 引用时注入 AI 任务</span>
                <button
                  className={styles.descriptionExpand}
                  onPointerDown={description.prepareExpanded}
                  onClick={description.openExpanded}
                >
                  ⛶ 放大编辑
                </button>
              </div>
              <textarea
                className={`${styles.desc} ${styles.descriptionMain}`}
                value={description.value}
                placeholder={copy.descriptionPlaceholder}
                onChange={(e) => description.updateValue(e.target.value)}
                onBlur={description.save}
              />
              <div className={styles.descriptionMeta}>
                <small>支持长文本，字数不限</small>
                <small>{description.length} 字</small>
              </div>
            </div>

            <div className={`${styles.card} ${styles.editorColumn} ${styles.mediaCard}`}>
              <div className={styles.cHead}>
                <b>形象与媒体</b>
                <span>★ 主形象即画布卡面；{copy.mediaHint}</span>
                <button className={styles.syncMedia} disabled={p.busy} onClick={p.syncCharacterMedia}>
                  整理现有媒体
                </button>
              </div>
              <div className={`${styles.gallery} ${styles.mediaGallery}`}>
                {d.images.map((image) => (
                  <figure key={image.assetId} className={styles.fig}>
                    <div className={styles.pic}>
                      {image.kind === 'img' ? (
                        <img src={imagePreviewUrl(image.thumb)} alt={image.note || d.name} loading="lazy" decoding="async" />
                      ) : image.kind === 'video' ? (
                        <img src={mediaPosterUrl(image.thumb)} alt="视频封面" loading="lazy" decoding="async" />
                      ) : (
                        <div className={styles.audioPreview}>
                          <span className={styles.mediaGlyph}>♫<small>{image.note || `${d.name}的音频`}</small></span>
                          <LazyMedia key={image.thumb} url={image.thumb} kind="audio" label={image.note || d.name} />
                        </div>
                      )}
                      {image.isPrimary && image.kind === 'img' && <span className={styles.star}>★ 主形象</span>}
                      {image.kind !== 'audio' && (
                        <span className={styles.ops}>
                          {image.kind === 'img' && !image.isPrimary && (
                            <button disabled={p.busy} onClick={() => p.setPrimaryImage(image.assetId)}>
                              设为主形象
                            </button>
                          )}
                          <button disabled={p.busy} onClick={() => p.removeImage(image.assetId)}>
                            移除
                          </button>
                        </span>
                      )}
                    </div>
                    <input
                      className={styles.note}
                      defaultValue={image.note}
                      maxLength={60}
                      aria-label={`${image.kind === 'audio' ? '音频' : '形象'}名称 ${image.note || '未命名'}`}
                      placeholder={image.kind === 'audio' ? `音频名称:如 ${copy.noun}声线 / 环境音…` : copy.imageNotePlaceholder}
                      onBlur={(e) => p.commitImageNote(image.assetId, e.target.value)}
                    />
                    {image.kind === 'audio' && (
                      <div className={styles.audioActions}>
                        <button type="button" disabled={p.busy} onClick={() => p.copyCharacterMediaById(image.assetId)}>
                          复制音频到剪贴板
                        </button>
                        <button type="button" disabled={p.busy} onClick={() => p.removeImage(image.assetId)}>
                          移除音频
                        </button>
                      </div>
                    )}
                  </figure>
                ))}
                <div className={styles.figAdd}>
                  <button className={styles.ghost} disabled={p.busy} onClick={p.openPicker}>
                    从资产库选择
                  </button>
                  <button className={styles.ghost} disabled={p.busy} onClick={p.pickUploadImages}>
                    上传媒体
                  </button>
                  <button className={styles.ghost} disabled={p.busy} onClick={p.pasteMediaFromClipboard}>
                    粘贴媒体
                  </button>
                  <p>
                    支持上传或粘贴图片、音频、视频；
                    <br />
                    存入分类目录，保留文件名
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.edFoot}>
            <button className={styles.dangerBtn} disabled={p.busy} onClick={p.removeCharacter}>
              {copy.deleteLabel}
            </button>
            <span className={styles.edFlex} />
            <button className={styles.edDone} onClick={p.closeCharEditor}>
              完成
            </button>
          </div>
        </section>
      </div>

      {description.expanded && (
        <div className={styles.descriptionOverlay} onClick={(e) => e.target === e.currentTarget && description.closeExpanded()}>
          <section className={styles.descriptionModal} role="dialog" aria-modal="true" aria-label={`放大编辑${copy.noun}描述`}>
            <header className={styles.descriptionModalHead}>
              <div>
                <b>{d.name} · {copy.noun}描述</b>
                <small>完整编辑与查看 · 关闭后自动保存</small>
              </div>
              <button aria-label="关闭放大编辑" onClick={description.closeExpanded}>✕</button>
            </header>
            <textarea
              className={styles.descriptionModalInput}
              value={description.value}
              autoFocus
              placeholder={copy.descriptionPlaceholder}
              onChange={(e) => description.updateValue(e.target.value)}
            />
            <footer className={styles.descriptionModalFoot}>
              <small>字数不限 · 当前 {description.length} 字</small>
              <button onClick={description.closeExpanded}>完成编辑</button>
            </footer>
          </section>
        </div>
      )}
    </>
  )
}

export default function CharacterEditorDialog({ p }: Props) {
  const d = p.detailView
  if (!p.charEditorOpen || !d) return null
  return <CharacterEditorContent key={d.id} p={p} d={d} />
}
