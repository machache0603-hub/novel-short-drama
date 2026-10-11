import type { UserContentController } from '../logic/useUserContent'
import styles from '../styles/userContentDialog.module.css'

interface Props {
  view: UserContentController
}

export default function UserContentDialog({ view }: Props) {
  if (!view.user) return null
  const previewURL = `${window.location.origin}/?adminView=${encodeURIComponent(view.user.id)}#/workbench`
  return (
    <div className={styles.overlay} role="presentation">
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-label={`查看${view.user.nickname}的用户端内容`}>
        <header className={styles.header}>
          <div>
            <small>USER VIEW · READ ONLY</small>
            <h2>{view.user.nickname} 的用户端页面</h2>
            <p>下面是用户端同一套页面和布局。管理员查看模式为只读，左侧导航可切换编辑器、画布、锦囊、角色卡和资产库。</p>
          </div>
          <button className={styles.close} onClick={view.close} aria-label="关闭内容查看">×</button>
        </header>
        <div className={styles.frameWrap}>
          <iframe className={styles.frame} src={previewURL} title={`${view.user.nickname}的用户端内容`} />
        </div>
      </section>
    </div>
  )
}
