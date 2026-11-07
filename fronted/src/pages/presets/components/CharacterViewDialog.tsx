import type { PresetsController } from '../logic/usePresets'
import styles from '../styles/characterView.module.css'
import CharacterDescription from './CharacterDescription'
import LazyMedia from '../../../components/LazyMedia'
import { useOriginalImagePreview } from '../../../hooks/useOriginalImagePreview'

interface Props {
  p: PresetsController
}

// 角色卡只读详情 + 媒体灯箱:单击查看,编辑仍走独立编辑弹窗。
export default function CharacterViewDialog({ p }: Props) {
  const view = p.characterView
  const media = p.characterMediaView
  const { source, setPreviewEl, canViewOriginal, original, viewOriginal } = useOriginalImagePreview(media?.kind === 'img' ? media.url : undefined)
  if (!view) return null
  return (
    <>
      <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && p.closeCharacterView()}>
        <section className={styles.modal} role="dialog" aria-modal="true" aria-label={`查看${view.kindLabel} ${view.name}`}>
          <header className={styles.head}>
            <span className={styles.avatar}>{view.initial}</span>
            <div className={styles.identity}>
              <div>
                <h3>{view.name}</h3>
                <span className={styles.kind}>{view.kindLabel}</span>
              </div>
              <small>{view.collectionText} · 更新于 {view.updatedText} · 工作流里 @{view.name} 可引用</small>
            </div>
            <div className={styles.headActions}>
              <button onClick={p.copyCharacterData}>复制{view.kindLabel}资料</button>
              <button className={styles.edit} onClick={() => p.openCharEditor(view.id)}>
                编辑
              </button>
              <button className={styles.close} aria-label={`关闭${view.kindLabel}详情`} onClick={p.closeCharacterView}>
                ✕
              </button>
            </div>
          </header>

          <div className={styles.scroll}>
            <div className={styles.infoGrid}>
              <section className={styles.infoCard}>
                <h4>基本资料</h4>
                <dl>
                  <div>
                    <dt>{view.kindLabel}名称</dt>
                    <dd>{view.name}</dd>
                  </div>
                  <div>
                    <dt>别名</dt>
                    <dd>{view.aliases.length ? view.aliases.join(' · ') : '暂无别名'}</dd>
                  </div>
                  <div>
                    <dt>描述</dt>
                    <CharacterDescription
                      content={view.description}
                      emptyText={`暂无${view.kindLabel}描述`}
                    />
                  </div>
                </dl>
              </section>

              <section className={styles.infoCard}>
                <h4>{view.kindLabel === '人物' ? '人物关系' : '关联关系'}</h4>
                {view.relations.length ? (
                  <ul className={styles.relations}>
                    {view.relations.map((relation) => (
                      <li key={relation.id}>
                        <b>{relation.otherName}</b>
                        <span>{relation.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.empty}>暂无已设定的关联关系</p>
                )}
              </section>
            </div>

            <section className={styles.mediaSection}>
              <div className={styles.sectionHead}>
                <h4>形象与媒体资料</h4>
                <span>点击素材查看详情;每项媒体可直接复制</span>
              </div>
              {view.images.length ? (
                <div className={styles.mediaGrid}>
                  {view.images.map((item) => (
                    <article key={item.assetId} className={styles.mediaCard}>
                      <button
                        className={styles.mediaPreview}
                        title={`查看 ${item.name}`}
                        onClick={() => p.openCharacterMedia(item.assetId)}
                      >
                        <span className={styles.thumb} data-kind={item.kind}>
                          {item.kind === 'img' && item.url ? (
                            <img src={item.url} alt={item.name} loading="lazy" />
                          ) : item.kind === 'video' && item.url ? (
                            <video src={item.url} muted preload="metadata" />
                          ) : (
                            <i>{item.kind === 'audio' ? '♫' : '◇'}</i>
                          )}
                          {item.isPrimary && <em>★ 主形象</em>}
                        </span>
                        <span className={styles.mediaText}>
                          <b>{item.name}</b>
                          <small>
                            {item.kindText} · {item.sizeText}
                          </small>
                        </span>
                      </button>
                      <div className={styles.mediaActions}>
                        <button title={`复制原文件：${item.assetName}`} onClick={() => p.copyCharacterMediaById(item.assetId)}>{item.copyLabel}</button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <p className={styles.empty}>还没有媒体资料,点「编辑」可从资产库添加或上传媒体。</p>
              )}
            </section>
          </div>
        </section>
      </div>

      {media && (
        <div className={styles.mediaOverlay} role="dialog" aria-modal="true" aria-label={`预览 ${media.name}`}>
          <header className={styles.mediaTop}>
            <div>
              <b>{media.name}</b>
              <small>
                {media.kindText} · {media.sizeText} · {media.sourceText}
              </small>
            </div>
            <button title={`复制原文件：${media.assetName}`} onClick={p.copyCharacterMedia}>{media.copyLabel}</button>
            <button onClick={p.copyCharacterMediaAddress}>复制地址</button>
            {canViewOriginal && <button onClick={viewOriginal} disabled={original}>{original ? '当前原图' : '查看原图'}</button>}
            <button className={styles.mediaClose} aria-label="关闭媒体预览" onClick={p.closeCharacterMedia}>
              ✕
            </button>
          </header>
          <div className={styles.mediaBody}>
            <div className={styles.mediaStage}>
              {media.kind === 'img' && media.url ? (
                <img ref={setPreviewEl} src={source} alt={media.name} decoding="async" />
              ) : media.kind === 'video' && media.url ? (
                <LazyMedia key={media.url} url={media.url} label={media.name} />
              ) : media.kind === 'audio' && media.url ? (
                <div className={styles.audioPlayer}>
                  <span>♫</span>
                  <b>{media.name}</b>
                  <LazyMedia key={media.url} url={media.url} kind="audio" label={media.name} />
                </div>
              ) : (
                <div className={styles.fileFallback}>该类型暂不支持在线预览</div>
              )}
            </div>
            <aside className={styles.metaPanel}>
              <h4>素材数据</h4>
              <dl>
                <div><dt>所属{view.kindLabel}</dt><dd>{view.name}</dd></div>
                <div><dt>形象名称</dt><dd>{media.name}</dd></div>
                <div><dt>文件名</dt><dd>{media.assetName}</dd></div>
                <div><dt>类型</dt><dd>{media.kindText}</dd></div>
                <div><dt>MIME</dt><dd>{media.mime}</dd></div>
                <div><dt>大小</dt><dd>{media.sizeText}</dd></div>
                <div><dt>来源</dt><dd>{media.sourceText}</dd></div>
                <div><dt>目录</dt><dd>{media.dirText}</dd></div>
                <div><dt>更新</dt><dd>{media.updatedText}</dd></div>
                <div><dt>标签</dt><dd>{media.tags.length ? media.tags.join(' · ') : '无'}</dd></div>
                <div className={styles.assetId}><dt>资产 ID</dt><dd>{media.assetId}</dd></div>
              </dl>
            </aside>
          </div>
        </div>
      )}
    </>
  )
}
