import type { WorkbenchController } from '../logic/useWorkbench'
import FileTree from './FileTree'
import SearchPanel from './SearchPanel'
import { IconFilePlus, IconFolder, IconFolderPlus, IconLocal, IconSearch, IconServer } from './Icons'
import styles from '../styles/sideBar.module.css'

interface SideBarProps {
  wb: WorkbenchController
  setPanelEl: (el: HTMLElement | null) => void
}

export default function SideBar({ wb, setPanelEl }: SideBarProps) {
  return (
    <aside className={styles.sidebar} ref={setPanelEl}>
      <div className={styles.brand}>
        <div className={styles.mark}><IconFolder /></div>
        <h1 className={styles.title}>
          编辑器
          <small>文件与目录</small>
        </h1>
      </div>

      <div className={styles.seg} role="group" aria-label="文件来源">
        <button
          className={styles.segBtn}
          aria-pressed={wb.source === 'local'}
          onClick={() => wb.setSource('local')}
        >
          <IconLocal />
          本地目录
        </button>
        <button
          className={styles.segBtn}
          aria-pressed={wb.source === 'server'}
          onClick={() => wb.setSource('server')}
        >
          <IconServer />
          服务器
        </button>
        <button
          className={styles.segBtn}
          aria-pressed={wb.source === 'remote'}
          title={wb.remote.connected ? `已连接 ${wb.remoteLabel}` : '连接你的 Linux 服务器(SSH)'}
          onClick={wb.onRemoteSourceClick}
        >
          <IconServer />
          远程
        </button>
      </div>

      {wb.source === 'remote' && wb.remote.connected && (
        <div className={styles.remoteBar}>
          <span className={styles.remoteDot} />
          <span className={styles.remoteName} title={`${wb.remoteLabel} · ${wb.remoteRoot}`}>
            {wb.remoteLabel}
            <small>{wb.remoteRoot || '未选择目录'}</small>
          </span>
          <button className={styles.remoteBtn} title="更换要打开的目录" onClick={wb.remote.openDirPicker}>
            换目录
          </button>
          <button className={styles.remoteBtn} onClick={wb.disconnectRemoteSource}>
            断开
          </button>
        </div>
      )}

      <div className={styles.tools}>
        <button
          className={styles.viewBtn}
          aria-pressed={wb.sideView === 'files'}
          onClick={() => wb.setSideView('files')}
        >
          <IconFolder />
          文件
        </button>
        <button
          className={styles.viewBtn}
          aria-pressed={wb.sideView === 'search'}
          onClick={() => wb.setSideView('search')}
        >
          <IconSearch />
          搜索
        </button>
        <span className={styles.spacer} />
        <button
          className={styles.iconBtn}
          title="新建文件"
          aria-label="新建文件"
          onClick={wb.newFileAtRoot}
        >
          <IconFilePlus />
        </button>
        <button
          className={styles.iconBtn}
          title="新建文件夹"
          aria-label="新建文件夹"
          onClick={wb.newDirAtRoot}
        >
          <IconFolderPlus />
        </button>
      </div>

      {wb.reconnect && wb.source === 'local' && (
        <div className={styles.reconnect}>
          <span className={styles.reconnectText}>
            上次打开的目录「{wb.reconnect.name}」需要重新授权
          </span>
          <button className={styles.reconnectBtn} onClick={wb.reconnectFolder}>
            重新连接
          </button>
          <button
            className={styles.reconnectClose}
            title="忽略"
            aria-label="忽略重新连接提示"
            onClick={wb.dismissReconnect}
          >
            ✕
          </button>
        </div>
      )}

      <div className={styles.panel}>
        {wb.sideView === 'files' ? <FileTree wb={wb} /> : <SearchPanel wb={wb} />}
      </div>

      <div className={styles.foot}>
        <span className={styles.dot} />
        {wb.footText}
      </div>
    </aside>
  )
}
