import { useCanvasVideoDialog } from '../logic/useCanvasVideoDialog'
import styles from '../styles/canvasVideoDialog.module.css'

export default function CanvasVideoDialog({ onClose }: { onClose: () => void }) {
  const { setDialogEl, ...ui } = useCanvasVideoDialog(onClose)
  return <div className={styles.overlay} onKeyDown={ui.onKeyDown}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="画布协议连接" tabIndex={-1} ref={setDialogEl}>
      <header><div><h2>画布协议连接</h2><p>选择本机执行方式，连接后在视频任务中选择对应的 Fast 模型。</p></div><button type="button" onClick={ui.onClose} aria-label="关闭画布协议连接">×</button></header>
      <div className={styles.clients}>
        <article><h3>EXE 辅助程序</h3><p>双击安装包，可选择安装位置并创建快捷方式。软件内可检查更新；连接后可使用独立访客会话。</p><a href="/clients/mojian-canvas-helper-setup.exe" download>下载 Windows 安装包</a></article>
        <article><h3>Chrome 桥接扩展</h3><p>解压扩展，在扩展管理页开启开发者模式并加载目录，再粘贴连接信息。自动会话池需同时运行辅助程序，将软件中的本机连接信息粘贴到扩展。</p><a href="/extensions/doubao-canvas-bridge.zip" download>下载 Chrome 桥接扩展</a></article>
      </div>
      <p className={styles.note}>当前支持 Seedance 2.0 Fast 文生视频、全能参考与 1～100 项批量队列。自动会话池需 EXE 0.1.6，Chrome 方式另需桥接 0.1.5；默认同时保留 3 份独立配置，每份最多两项并行、两次提交后使用下一份配置，成功或失败均计数。原任务确认回传后才清理对应配置，结果不明时保留。审核失败后可选择原节点重试或重新生成；原节点重试需 EXE 0.1.14／桥接 0.1.10，原会话须保留且有剩余提交许可，保留最多 30 分钟及 6 份空闲配置。参考素材最多 10 张图片与 1 个 MP4 视频，不支持音频。无需导入豆包账号或登录 Cookie；实际权限和额度以服务端返回为准。本站不收模型费，执行期间保持客户端运行。</p>
      <div className={styles.devices} aria-label="已连接客户端">{ui.devices.length ? ui.devices.map(device => <div key={device.id} className={styles.device}>
        <div><strong>{device.name}</strong><small>{device.runtimeLabel} · {device.online ? '在线' : '离线'}{device.version ? ` · v${device.version}` : ''}</small></div><button type="button" disabled={ui.busy} onClick={() => ui.revoke(device.id)}>解除连接</button>
      </div>) : <p>尚未连接客户端。下载其中一种，或分别连接两种执行方式。</p>}</div>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="canvas-video-pairing">连接信息 · 5 分钟有效，仅使用一次</label><textarea id="canvas-video-pairing" readOnly value={ui.connection} rows={3} /><button type="button" onClick={ui.copyPairing}>复制连接信息</button></div>}
      <p className={styles.message} role="status">{ui.message}</p>
      <footer><button type="button" disabled={ui.busy} onClick={ui.createPairing}>{ui.pairing ? '重新创建连接码' : '创建连接码'}</button><button type="button" onClick={ui.onClose}>完成</button></footer>
    </section>
  </div>
}
