import type { AssetsController } from '../logic/useAssets'
import styles from '../styles/toolbar.module.css'

interface AssetToolbarProps {
  as: AssetsController
}

const KIND_CHIPS = [
  { key: 'all', label: '全部' },
  { key: 'img', label: '图片' },
  { key: 'audio', label: '音频' },
  { key: 'video', label: '视频' },
  { key: 'doc', label: '其他' },
]

export default function AssetToolbar({ as }: AssetToolbarProps) {
  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.crumbs}>
          <button onClick={() => as.setDir('')}>{as.source === 'server' ? '服务器' : '本地'}</button>
          {as.crumbs.map((seg, i) => (
            <span key={i} className={styles.crumbSeg}>
              /
              {i === as.crumbs.length - 1 ? (
                <b>{seg}</b>
              ) : (
                <button onClick={() => as.setDir(as.crumbs.slice(0, i + 1).join('/'))}>{seg}</button>
              )}
            </span>
          ))}
          {as.dir !== '' && (
            <>
              <button
                className={`${styles.delDir} ${styles.renameDir}`}
                title="重命名当前目录"
                aria-label="重命名当前目录"
                onClick={as.renameCurrentDir}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m3 11.5-.5 2 2-.5 7.8-7.8-1.5-1.5zM9.8 4.7l1.5 1.5" />
                </svg>
              </button>
              <button className={styles.delDir} title="删除当前目录" aria-label="删除当前目录" onClick={as.deleteCurrentDir}>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M2.5 4h11M6.5 4V2.8A0.8 0.8 0 0 1 7.3 2h1.4a0.8 0.8 0 0 1 .8.8V4m2.7 0-.6 9.2a1 1 0 0 1-1 .8H5.4a1 1 0 0 1-1-.8L3.8 4" />
                </svg>
              </button>
            </>
          )}
        </div>
        <label className={styles.search}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
          <input placeholder="搜索当前列表…" value={as.q} onChange={(e) => as.onSearch(e.target.value)} />
        </label>
        <div className={styles.viewSeg} role="group" aria-label="视图切换">
          <button className={styles.viewBtn} aria-pressed={as.view === 'grid'} title="网格视图" onClick={() => as.setView('grid')}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" />
              <rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" />
            </svg>
          </button>
          <button className={styles.viewBtn} aria-pressed={as.view === 'list'} title="列表视图" onClick={() => as.setView('list')}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
              <path d="M5 3.5h9M5 8h9M5 12.5h9M2 3.5h.01M2 8h.01M2 12.5h.01" />
            </svg>
          </button>
          <button className={styles.viewBtn} aria-pressed={as.view === 'gallery'} title="查看全部 · 大图(每行 6 列)" onClick={() => as.setView('gallery')}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="2" y="2.5" width="5.4" height="11" rx="1" /><rect x="8.6" y="2.5" width="5.4" height="11" rx="1" />
            </svg>
          </button>
        </div>
        <div className={styles.uploadWrap}>
          <button className={`${styles.btn} ${styles.primary}`} disabled={as.uploading}>
            {as.uploading ? '上传中…' : '↥ 上传 ▾'}
          </button>
          <div className={styles.uploadMenu}>
            <button onClick={as.pickFiles}>
              上传文件 <small>可多选</small>
            </button>
            <button onClick={as.pickFolder}>
              上传文件夹 <small>保留层级</small>
            </button>
            <div className={styles.uploadHint}>也可以把文件直接拖进页面</div>
          </div>
        </div>
      </div>

      <div className={styles.filters}>
        {KIND_CHIPS.map((c) => (
          <button
            key={c.key}
            className={styles.chip}
            aria-pressed={as.kindFilter === c.key}
            onClick={() => as.onKindFilter(c.key)}
          >
            {c.label}
          </button>
        ))}
        {as.tagFilter && (
          <span className={styles.activeTag}>
            标签:<b>{as.tagFilter}</b>
            <button aria-label="清除标签筛选" onClick={() => as.onTagFilter(null)}>
              ✕
            </button>
          </span>
        )}
      </div>

      <input id="assetFileInput" type="file" multiple hidden onChange={as.onFilesInput} />
      <input id="assetFolderInput" type="file" hidden onChange={as.onFolderInput} {...{ webkitdirectory: '' }} />
    </>
  )
}
