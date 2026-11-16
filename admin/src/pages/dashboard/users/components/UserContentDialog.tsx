import Icon from '../../../../components/Icon'
import type { UserContentController } from '../logic/useUserContent'
import styles from '../styles/userContentDialog.module.css'

interface Props {
  view: UserContentController
}

export default function UserContentDialog({ view }: Props) {
  if (!view.user) return null
  return (
    <div className={styles.overlay} role="presentation">
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-label={`查看${view.user.nickname}的用户端内容`}>
        <header className={styles.header}>
          <div>
            <small>只读查看</small>
            <h2>{view.user.nickname} 的用户端页面</h2>
            <p>只读查看用户内容。可切换锦囊、角色卡和资产库；画布请使用右侧入口。</p>
          </div>
          <div className={styles.actions}>
            <button className={styles.navigate} disabled={!view.frameReady} onClick={() => view.navigateView('assets')}>查看资产库</button>
            <button className={styles.navigate} disabled={!view.frameReady} onClick={() => view.navigateView('storyboard-flow')}>查看画布</button>
            <button className={styles.close} onClick={view.close} aria-label="关闭内容查看"><Icon name="close" size={18} /></button>
          </div>
        </header>
        <div className={styles.frameWrap}>
          {view.loading && <p role="status">正在打开只读查看页面…</p>}
          {view.error && <p role="alert">{view.error}</p>}
          {view.previewURL && <iframe key={view.frameKey} className={styles.frame} src={view.previewURL} onLoad={view.frameLoaded} sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerPolicy="no-referrer" title={`${view.user.nickname}的用户端内容`} />}
        </div>
      </section>
    </div>
  )
}
