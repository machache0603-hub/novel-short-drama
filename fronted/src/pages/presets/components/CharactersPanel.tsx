import type { PresetsController } from '../logic/usePresets'
import { KIND_LABELS, KIND_ORDER } from '../logic/types'
import CharacterViewDialog from './CharacterViewDialog'
import CharacterEditorDialog from './CharacterEditorDialog'
import GraphMenu from './GraphMenu'
import RelationGraph from './RelationGraph'
import RosterDragSurface from './RosterDragSurface'
import AssetLibraryDragSurface from './AssetLibraryDragSurface'
import ImageHoverPreview from './ImageHoverPreview'
import styles from '../styles/characters.module.css'

interface Props {
  p: PresetsController
}

// 角色卡页 = 沉浸式关系图画布:名册与资产库为画布上的悬浮面板(可收起),
// 单击角色打开只读资料页;铅笔按钮、双击或资料页按钮进入编辑弹窗。
export default function CharactersPanel({ p }: Props) {
  return (
    <main className={styles.stage}>
      <RelationGraph
        nodes={p.graphNodes}
        edges={p.graphEdgeViews}
        refImages={p.refImageViews}
        relEditView={p.relEditView}
        zoomPct={p.graphZoomPct}
        linkMode={p.linkMode}
        unplacedCount={p.unplacedCount}
        arrangingUnplaced={p.arrangingUnplaced}
        setWorldEl={p.setGraphWorldEl}
        setWrapEl={p.setGraphWrapEl}
        setGhostEl={p.setGhostLinkEl}
        nodeElRef={p.graphNodeElRef}
        edgeElRef={p.graphEdgeElRef}
        chipElRef={p.graphChipElRef}
        refImgElRef={p.refImgElRef}
        onDragOver={p.onGraphDragOver}
        onDrop={p.onGraphDrop}
        onCanvasMouseDown={p.onGraphCanvasMouseDown}
        onCanvasContextMenu={p.onGraphContextMenu}
        onCanvasDoubleClick={p.onGraphDoubleClick}
        onRefImgMouseDown={p.onRefImgMouseDown}
        onZoomIn={p.graphZoomIn}
        onZoomOut={p.graphZoomOut}
        onZoomReset={p.graphZoomReset}
        onFitAll={p.graphFitAll}
        onArrangeUnplaced={p.arrangeUnplacedCharacters}
        onNodeMouseDown={p.onGraphNodeMouseDown}
        onNodeEdit={p.openCharEditor}
        onNodeImgLoad={p.onNodeImgLoad}
        onNodeAssetDragOver={p.onNodeAssetDragOver}
        onNodeAssetDrop={p.onNodeAssetDrop}
        onLinkHandleMouseDown={p.onLinkHandleMouseDown}
        onEdgeChipClick={p.editRelationById}
        onRelEditField={p.setRelEditField}
        onRelEditClose={p.closeRelEdit}
        onRelEditSave={p.saveRelation}
        onRelEditRemove={p.removeRelation}
      />

      <nav
        className={styles.collectionBar}
        data-collapsed={!p.characterCollectionBarOpen}
        aria-label="角色卡作品分类"
      >
        <span className={styles.collectionLabel}>作品分类</span>
        {p.characterCollectionBarOpen ? (
          <>
            <div className={styles.collectionScroll} data-scroll="true">
              {p.characterCollectionViews.map((collection) => (
                <button
                  key={collection.value || '__unclassified__'}
                  data-selected={collection.selected}
                  title={`${collection.label}（${collection.count} 项）`}
                  onClick={() => p.selectCharacterCollection(collection.value)}
                >
                  <span>{collection.label}</span><i>{collection.count}</i>
                </button>
              ))}
            </div>
            {p.canManageCollection && (
              <div className={styles.collectionManage}>
                <button title="重命名当前作品分类" onClick={p.openCollectionRename}>改名</button>
                <button data-danger="true" title="删除当前作品分类" onClick={p.removeCurrentCollection}>删除</button>
              </div>
            )}
            <button className={styles.collectionAdd} onClick={p.openCollectionNew}>＋ 新建分类</button>
          </>
        ) : (
          <span className={styles.collectionSummary} title={p.currentCharacterCollectionView.label}>
            <b>{p.currentCharacterCollectionView.label}</b>
            <i>{p.currentCharacterCollectionView.count}</i>
          </span>
        )}
        <button
          className={styles.collectionToggle}
          title={p.characterCollectionBarOpen ? '收起并隐藏作品分类标签' : '展开作品分类标签'}
          aria-expanded={p.characterCollectionBarOpen}
          onClick={p.toggleCharacterCollectionBar}
        >
          {p.characterCollectionBarOpen ? '收起' : '展开'}
        </button>
      </nav>

      {/* 名册悬浮面板 */}
      {p.rosterOpen ? (
        <RosterDragSurface
          setPanelEl={p.setRosterPanelEl}
          onPointerDown={p.onRosterPanelPointerDown}
          onPointerMove={p.onRosterPanelPointerMove}
          onPointerFinish={p.finishRosterPanelDrag}
          onToggle={p.toggleRoster}
        >
          <div className={styles.rosterTools}>
            <label>
              <span>排列</span>
              <select value={p.rosterView.sort} onChange={(e) => p.changeRosterSort(e.target.value as typeof p.rosterView.sort)}>
                <option value="updated-desc">最近更新</option>
                <option value="updated-asc">最早更新</option>
                <option value="name-asc">名称升序</option>
                <option value="name-desc">名称降序</option>
                <option value="media-desc">媒体最多</option>
                <option value="media-asc">媒体最少</option>
              </select>
            </label>
            <label>
              <span>优先</span>
              <select value={p.rosterView.priority} onChange={(e) => p.changeRosterPriority(e.target.value as typeof p.rosterView.priority)}>
                <option value="none">常规显示</option>
                <option value="missing-image">缺图片优先</option>
                <option value="missing-audio">缺音频优先</option>
                <option value="missing-either">缺任一媒体优先</option>
              </select>
            </label>
            <span className={styles.rosterResult}>{p.rosterViews.length} 项</span>
          </div>
          <div className={styles.rosterBody}>
            {p.rosterViews.length === 0 && (
              <div className={styles.floatEmpty}>
                {p.characterQ ? '没有匹配的角色卡' : '还没有角色卡'}
                <small>{p.characterQ ? '换个名字或别名搜索' : '右键画布新建,或点右上角「导入 JSON」批量登记'}</small>
              </div>
            )}
            <div className={styles.rosterColumns} data-scroll="true">
              {p.rosterGroups.map((g) => (
                <section key={g.kind} className={styles.rosterGroup}>
                  <div className={styles.rosterGroupHead}>
                    <span>{g.label}</span>
                    <i>{g.items.length}</i>
                  </div>
                  <div className={styles.rosterColumnList} data-scroll="true">
                    {g.items.length === 0 && <div className={styles.rosterColumnEmpty}>暂无{g.label}</div>}
                    {g.items.map((c) => (
                      <button
                        key={c.id}
                        className={styles.floatItem}
                        draggable
                        title={`${c.name} · 图片 ${c.imageCount} · 音频 ${c.audioCount}${c.missingShape ? ` · 描述含 ${c.requiredShapeCount} 个形象，尚缺 ${c.missingShapeCount} 张图` : ''} · 拖入画布,点击查看资料,右键更多操作`}
                        onDragStart={(e) => p.onRosterDragStart(e, c.id)}
                        onClick={() => p.openCharacterView(c.id)}
                        onContextMenu={(e) => p.onRosterContextMenu(e, c.id)}
                      >
                        {c.thumb ? (
                          <img
                            className={styles.floatAva}
                            src={c.thumb}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                            onMouseEnter={(e) => p.showImageHoverPreview(e, c.thumb, c.name)}
                            onMouseMove={p.moveImageHoverPreview}
                            onMouseLeave={p.hideImageHoverPreview}
                          />
                        ) : (
                          <span className={styles.floatAvaFb}>{c.initial}</span>
                        )}
                        <span className={styles.floatText}>
                          <b>{c.name}</b>
                          <em>{c.aliasText}</em>
                          <span className={styles.rosterMedia}>
                            <i data-missing={c.missingImage}>图 {c.imageCount}</i>
                            <i data-missing={c.missingAudio}>音 {c.audioCount}</i>
                            {c.missingShape && (
                              <i
                                data-shape-missing="true"
                                title={`描述含 ${c.requiredShapeCount} 个形象，当前只有 ${c.imageCount} 张图片`}
                              >
                                形象 {c.imageCount}/{c.requiredShapeCount}
                              </i>
                            )}
                          </span>
                        </span>
                        <span className={styles.floatTag} data-on={c.onCanvas}>
                          {c.onCanvas ? '图中' : '拖入'}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </RosterDragSurface>
      ) : (
        <button className={`${styles.floatClosed} ${styles.floatRosterClosed}`} onClick={p.toggleRoster}>
          名册 »
        </button>
      )}

      {/* 资产库悬浮面板 */}
      {p.libOpen ? (
        <AssetLibraryDragSurface
          setPanelEl={p.setAssetLibraryPanelEl}
          onPointerDown={p.onAssetLibraryPanelPointerDown}
          onPointerMove={p.onAssetLibraryPanelPointerMove}
          onPointerFinish={p.finishAssetLibraryPanelDrag}
          onToggle={p.toggleLib}
        >
          <select
            className={styles.floatDirSel}
            aria-label="目录筛选"
            value={p.libDir}
            onChange={(e) => p.onLibDirChange(e.target.value)}
          >
            <option value="">全部目录</option>
            {p.assetDirs.map((d) => (
              <option key={d.path} value={d.path}>
                {d.label}
              </option>
            ))}
          </select>
          <input
            className={styles.floatSearch}
            value={p.libQ}
            placeholder="搜索媒体名(全库)…"
            onChange={(e) => p.onLibQChange(e.target.value)}
          />
          <div className={styles.floatGrid} data-scroll="true">
            {p.libLoading && <div className={styles.floatEmpty}>加载中…</div>}
            {!p.libLoading && p.libViews.length === 0 && <div className={styles.floatEmpty}>资产库还没有可用媒体</div>}
            {p.libViews.map((a) => (
              <button
                key={a.id}
                className={styles.floatThumb}
                title={`${a.name}(${a.dir || '根目录'})· 拖到角色卡后会复制到分类目录,右键重命名/删除`}
                draggable
                onDragStart={(e) => p.onLibDragStart(e, a.id)}
                onClick={() => p.addLibImage(a.id)}
                onContextMenu={(e) => p.onLibContextMenu(e, a.id)}
              >
                {a.kind === 'img' ? (
                  <img
                    src={a.thumb}
                    alt={a.name}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onMouseEnter={(e) => p.showImageHoverPreview(e, a.thumb, a.name)}
                    onMouseMove={p.moveImageHoverPreview}
                    onMouseLeave={p.hideImageHoverPreview}
                  />
                ) : a.kind === 'video' ? (
                  <video src={a.thumb} muted preload="metadata" draggable={false} />
                ) : (
                  <span className={styles.floatMediaGlyph}>♫<small>{a.kindText}</small></span>
                )}
              </button>
            ))}
          </div>
        </AssetLibraryDragSurface>
      ) : (
        <button className={`${styles.floatClosed} ${styles.floatLibClosed}`} onClick={p.toggleLib}>
          资产库 »
        </button>
      )}

      <ImageHoverPreview
        preview={p.imageHoverPreview}
        setPreviewEl={p.setImageHoverPreviewEl}
        onImageLoad={p.repositionImageHoverPreview}
      />

      {/* 画布右键菜单(独立组件:含定位用回调 ref,须窄化接收) */}
      <GraphMenu
        menu={p.graphMenu}
        menuElRef={p.graphMenuElRef}
        onClose={p.closeGraphMenu}
        onNewCharacter={p.menuNewCharacter}
        onInsert={p.menuInsert}
        onEditCharacter={p.menuEditCharacter}
        onStartLink={p.menuStartLink}
        onPickPrimary={p.menuPickPrimary}
        onRemoveFromCanvas={p.menuRemoveFromCanvas}
        onDeleteCharacter={p.menuDeleteCharacter}
        onDeleteRefImage={p.menuDeleteRefImage}
        onRenameLibAsset={p.menuRenameLibAsset}
        onDeleteLibAsset={p.menuDeleteLibAsset}
      />

      <CharacterViewDialog p={p} />

      {p.collectionNewOpen && (
        <div className={styles.menuOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closeCollectionNew()}>
          <div className={styles.quickBox} role="dialog" aria-modal="true" aria-label={p.collectionRenaming ? '重命名角色卡分类' : '新建角色卡分类'}>
            <h4>{p.collectionRenaming ? '重命名作品分类' : '新建作品分类'}</h4>
            <p className={styles.quickHint}>{p.collectionRenaming ? '分类下的角色卡与画布参考图会一起移动。' : '例如“桑麻纪”。进入后只显示该作品的角色卡,新建和导入也默认归入这里。'}</p>
            <label className={styles.quickField}>
              <span>分类名称</span>
              <input
                value={p.collectionDraft}
                maxLength={40}
                autoFocus
                placeholder="如:桑麻纪"
                onChange={(e) => p.setCollectionDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && p.saveCollectionNew()}
              />
            </label>
            <div className={styles.quickBtns}>
              <button onClick={p.closeCollectionNew}>取消</button>
              <button className={styles.quickPrimary} disabled={p.busy} onClick={p.saveCollectionNew}>{p.collectionRenaming ? '保存新名称' : '创建并进入'}</button>
            </div>
          </div>
        </div>
      )}

      {/* 右键新建空白角色:先填名字/别名即可入册,形象稍后补 */}
      {p.quickNew && (
        <div className={styles.menuOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closeQuickNew()}>
          <div className={styles.quickBox} role="dialog" aria-modal="true" aria-label={`新建${KIND_LABELS[p.quickNew.kind]}`}>
            <h4>新建{KIND_LABELS[p.quickNew.kind]}</h4>
            <p className={styles.quickHint}>不必上传图片:名字与别名先登记进名册,描述与形象可稍后在编辑弹窗补全。</p>
            <div className={styles.quickField}>
              <span>类型</span>
              <div className={styles.kindPick} role="group" aria-label="类型">
                {KIND_ORDER.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={p.quickNew?.kind === k ? styles.kindOn : styles.kindBtn}
                    onClick={() => p.setQuickNewKind(k)}
                  >
                    {KIND_LABELS[k]}
                  </button>
                ))}
              </div>
            </div>
            <label className={styles.quickField}>
              <span>{KIND_LABELS[p.quickNew.kind]}名称(必填)</span>
              <input
                value={p.quickNew.name}
                maxLength={40}
                autoFocus
                placeholder="如:陈北冥"
                onChange={(e) => p.setQuickNewField('name', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && p.saveQuickNew()}
              />
            </label>
            <label className={styles.quickField}>
              <span>别名(可选,逗号分隔)</span>
              <input
                value={p.quickNew.aliases}
                placeholder="如:北冥,废人,天才陈北冥"
                onChange={(e) => p.setQuickNewField('aliases', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && p.saveQuickNew()}
              />
            </label>
            <div className={styles.quickBtns}>
              <button onClick={p.closeQuickNew}>取消</button>
              <button className={styles.quickPrimary} disabled={p.busy} onClick={p.saveQuickNew}>
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 资产库图片重命名弹层 */}
      {p.renameBox && (
        <div className={styles.menuOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closeRenameBox()}>
          <div className={styles.quickBox} role="dialog" aria-modal="true" aria-label="重命名资产">
            <h4>重命名资产</h4>
            <label className={styles.quickField}>
              <span>文件名</span>
              <input
                value={p.renameBox.name}
                maxLength={120}
                autoFocus
                onChange={(e) => p.setRenameBoxName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && p.saveRenameBox()}
              />
            </label>
            <div className={styles.quickBtns}>
              <button onClick={p.closeRenameBox}>取消</button>
              <button className={styles.quickPrimary} disabled={p.busy} onClick={p.saveRenameBox}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 更换主形象弹层 */}
      {p.primaryPickView && (
        <div className={styles.menuOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closePrimaryPick()}>
          <div className={styles.primaryPick} role="dialog" aria-modal="true" aria-label="更换主形象">
            <h4>更换「{p.primaryPickView.name}」的主形象</h4>
            {p.primaryPickView.images.length === 0 ? (
              <p className={styles.primaryEmpty}>TA 还没有形象;先在编辑弹窗里添加图片。</p>
            ) : (
              <div className={styles.primaryGrid}>
                {p.primaryPickView.images.map((im) => (
                  <button
                    key={im.assetId}
                    className={styles.primaryCell}
                    data-primary={im.isPrimary}
                    title={im.note || (im.isPrimary ? '当前主形象' : '设为主形象')}
                    onClick={() => p.pickPrimaryImage(im.assetId)}
                  >
                    <img src={im.thumb} alt={im.note} loading="lazy" />
                    {im.isPrimary && <i>★ 当前</i>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <CharacterEditorDialog p={p} />
    </main>
  )
}
