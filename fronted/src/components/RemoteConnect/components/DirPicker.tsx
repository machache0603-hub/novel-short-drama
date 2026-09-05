import type { RemoteConnectController } from '../logic/useRemoteConnect'
import styles from '../styles/remoteConnect.module.css'

interface DirPickerProps {
  rc: RemoteConnectController
}

function IconFolder() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M1.5 4.5A1.5 1.5 0 0 1 3 3h3l1.5 1.8H13A1.5 1.5 0 0 1 14.5 6.3v5.2A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z" />
    </svg>
  )
}

// DirPicker 服务器目录选择器:从根目录 / 开始逐层进入,选定的目录成为该页面的工作根目录。
export default function DirPicker({ rc }: DirPickerProps) {
  return (
    <>
      <div className={styles.head}>
        <span className={styles.mark}>
          <IconFolder />
        </span>
        <h4>
          选择要打开的目录
          {rc.serverLabel && <small className={styles.headSub}>{rc.serverLabel}</small>}
        </h4>
        <button className={styles.close} aria-label="关闭" onClick={rc.closeDialog}>
          ✕
        </button>
      </div>

      <div className={styles.pathBar}>
        <button className={styles.upBtn} title="上级目录" aria-label="上级目录" onClick={rc.upDir}>
          ↑
        </button>
        <div className={styles.crumbs}>
          {rc.crumbs.map((c, i) => (
            <span key={c.path} className={styles.crumbWrap}>
              {i > 0 && <span className={styles.sep}>/</span>}
              <button className={styles.crumb} onClick={() => rc.enterDir(c.path)}>
                {c.name}
              </button>
            </span>
          ))}
        </div>
        {rc.homePath && (
          <button className={styles.chip} title={rc.homePath} onClick={rc.gotoHome}>
            家目录
          </button>
        )}
      </div>

      <div className={styles.addr}>
        <input
          className={styles.input}
          placeholder="直接输入绝对路径,如 /var/www/media"
          value={rc.pathInput}
          onChange={(e) => rc.setPathInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && rc.gotoInput()}
        />
        <button className={styles.btn} onClick={rc.gotoInput}>
          跳转
        </button>
      </div>

      {rc.browseError && <div className={styles.error}>{rc.browseError}</div>}

      <div className={styles.dirList}>
        {rc.browsing ? (
          <div className={styles.listHint}>读取中…</div>
        ) : rc.dirs.length === 0 ? (
          <div className={styles.listHint}>此目录下没有子目录,可直接「打开此目录」</div>
        ) : (
          rc.dirs.map((d) => (
            <div key={d.path} className={styles.dirRow}>
              <button className={styles.dirBtn} onClick={() => rc.enterDir(d.path)}>
                <IconFolder />
                <span className={styles.dirName}>{d.name}</span>
              </button>
              <button className={styles.useBtn} onClick={() => rc.chooseDir(d.path)}>
                打开
              </button>
            </div>
          ))
        )}
      </div>

      <div className={styles.btns}>
        <span className={styles.curPath} title={rc.browsePath}>
          当前:{rc.browsePath}
        </span>
        <button className={styles.btn} onClick={rc.closeDialog}>
          取消
        </button>
        <button className={`${styles.btn} ${styles.primary}`} disabled={rc.browsing} onClick={rc.confirmDir}>
          打开此目录
        </button>
      </div>
    </>
  )
}
