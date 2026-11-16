import { createPortal } from 'react-dom'
import type { MediaStorageController } from '../logic/useMediaStorage'
import styles from '../styles/mediaStorage.module.css'

// 本地资源窗口：由画布命令窗口或按钮打开，缓存统计与清理逻辑在 useMediaStorage。
export default function MediaStorageDialog({ ui }: { ui: MediaStorageController }) {
  const { setDialogEl } = ui
  if (!ui.visible || !ui.open) return null
  return createPortal(<dialog ref={setDialogEl} className={styles.dialog} onCancel={ui.close} aria-label="本地资源">
    <header><div><h2>本地资源</h2><p>减少重复下载，原始素材仍保存在云端。</p></div><button onClick={ui.close} aria-label="关闭本地资源">✕</button></header>
    <section><h3>预览缓存</h3><strong>{ui.usage} <small>/ 当前上限 {ui.limit}</small></strong><p>{ui.count} 个图片预览与视频封面。默认最多 256 MiB，空间不足时自动降低，并清理长期未使用的预览。</p><button onClick={ui.clearPreviews} disabled={ui.busy}>清理预览缓存</button></section>
    <section><h3>本机原件</h3><strong>{ui.files} 个文件关联</strong><p>通过“另存为”保存，或在查看素材时选择“关联本地文件”。播放和查看原图时优先读取内容一致且已授权的本机文件；不可用时自动读取云端。</p><button onClick={ui.forgetFiles} disabled={ui.busy || !ui.files}>解除全部本地关联</button><small>仅解除此浏览器中的关联，不会删除电脑里的文件。</small></section>
    {ui.error && <p role="status" className={styles.error}>{ui.error}</p>}
    <footer><span>关联按账号与素材版本隔离，电脑路径不会上传。</span><button onClick={ui.close}>完成</button></footer>
  </dialog>, document.body)
}
