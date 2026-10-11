import type { AssetsController } from '../logic/useAssets'
import type { DirNode } from '../logic/types'
import styles from '../styles/sideBar.module.css'

interface AssetSideBarProps {
  as: AssetsController
  setPanelEl: (el: HTMLElement | null) => void
}

export default function AssetSideBar({ as, setPanelEl }: AssetSideBarProps) {
  function renderNodes(nodes: DirNode[]) {
    return nodes.map((n) => (
      <div key={n.path}>
        <button
          className={`${styles.treeItem} ${as.dir === n.path && !as.tagFilter ? styles.current : ''}`}
          onClick={() => as.setDir(n.path)}
          onContextMenu={(e) => as.onDirContextMenu(e, n.path)}
          onDragOver={as.onDirDragOver}
          onDrop={(e) => as.onDirDrop(e, n.path)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.8H13A1.5 1.5 0 0 1 14.5 6.3v5.2A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z" />
            {n.children.length > 0 && <path d="M5.5 9.8h5" />}
          </svg>
          <span className={styles.treeName}>{n.name}</span>
          <span className={styles.cnt}>{n.count}</span>
        </button>
        {n.children.length > 0 && <div className={styles.kids}>{renderNodes(n.children)}</div>}
      </div>
    ))
  }

  return (
    <aside className={styles.side} ref={setPanelEl}>
      <div className={styles.brand}>
        <h1>资产库</h1>
        <small>漫剧造梦场 · 素材资产管理</small>
      </div>

      <div className={styles.seg} role="group" aria-label="文件来源">
        <button className={styles.segBtn} aria-pressed={as.source === 'local'} onClick={() => as.setSource('local')}>
          本地
        </button>
        <button className={styles.segBtn} aria-pressed={as.source === 'server'} onClick={() => as.setSource('server')}>
          平台
        </button>
        <button
          className={styles.segBtn}
          aria-pressed={as.source === 'remote'}
          title={as.remote.connected ? `已连接 ${as.remoteLabel}` : '连接你的 Linux 服务器(SSH)'}
          onClick={as.onRemoteSourceClick}
        >
          远程
        </button>
      </div>

      {as.source === 'local' && as.localName && (
        <div className={styles.remoteBar}>
          <span className={styles.remoteDot} />
          <span className={styles.remoteName} title={`已打开本地文件夹「${as.localName}」`}>
            {as.localName}
            <small>本地文件夹 · 仅本机读写</small>
          </span>
          <button className={styles.remoteBtn} title="打开其他本地文件夹" onClick={() => void as.pickLocalFolder()}>
            换文件夹
          </button>
        </div>
      )}

      {as.source === 'remote' && as.remote.connected && (
        <div className={styles.remoteBar}>
          <span className={styles.remoteDot} />
          <span className={styles.remoteName} title={`${as.remoteLabel} · ${as.remoteRoot}`}>
            {as.remoteLabel}
            <small>{as.remoteRoot || '未选择目录'}</small>
          </span>
          <button className={styles.remoteBtn} title="更换要打开的目录" onClick={as.remote.openDirPicker}>
            换目录
          </button>
          <button className={styles.remoteBtn} onClick={as.disconnectRemoteSource}>
            断开
          </button>
        </div>
      )}

      <div className={styles.scroll}>
        <div className={styles.label}>
          目录
          <button className={styles.labelBtn} title="在当前目录新建子目录" onClick={as.createDirHere}>
            ＋
          </button>
        </div>
        <div className={styles.tree}>
          <button
            className={`${styles.treeItem} ${as.dir === '' && !as.tagFilter ? styles.current : ''}`}
            onClick={() => as.setDir('')}
            onContextMenu={(e) => as.onDirContextMenu(e, '')}
            onDragOver={as.onDirDragOver}
            onDrop={(e) => as.onDirDrop(e, '')}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="2" />
              <path d="M2 6h12" />
            </svg>
            <span className={styles.treeName}>全部资产</span>
          </button>
          {renderNodes(as.tree)}
          {as.source === 'local' && !as.localName && (
            <button className={styles.pickBtn} onClick={as.pickLocalFolder}>
              打开本地文件夹…
            </button>
          )}
        </div>

        {as.supportsTags && (
          <>
            <div className={styles.label}>标签</div>
            <div className={styles.tags}>
              {as.tags.length === 0 ? (
                <div className={styles.empty}>还没有标签 · 在资产详情里添加</div>
              ) : (
                as.tags.map((t) => (
                  <button
                    key={t.tag}
                    className={styles.tag}
                    aria-pressed={as.tagFilter === t.tag}
                    onClick={() => as.onTagFilter(t.tag)}
                  >
                    <i />
                    {t.tag}
                    <small>{t.count}</small>
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </div>

      <div className={styles.foot}>
        {as.source === 'server'
          ? '资产与标签存 PostgreSQL'
          : as.source === 'remote'
            ? `远程 · ${as.remoteRoot || '未选择目录'} · 经 SSH/SFTP 读写`
            : `本地 · ${as.localName || '未打开'} · 仅本机读写`}
      </div>
    </aside>
  )
}
