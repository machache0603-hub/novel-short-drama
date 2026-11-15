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
      <p id="canvas-connection-message" className={styles.message} role="status" aria-live="polite" tabIndex={-1}>{ui.message}</p>
      <div className={styles.devices} aria-label="已连接客户端">{ui.devices.length ? ui.devices.map(device => <article key={device.id} className={styles.device} aria-label={`${device.name} · ${device.shortId}`}>
        <div className={styles.deviceTop}>
          <div><strong>{device.name}</strong><small>{device.runtimeLabel} · {device.stateLabel}{device.version ? ` · v${device.version}` : ''}</small><small>连接编号 · {device.shortId}{device.pending.blocked ? device.pending.count ? ` · ${device.pending.count} 项待处理任务` : ' · 有待处理任务' : ''}</small></div>
          <button id={`canvas-disconnect-${device.id}`} type="button" disabled={ui.busy} onClick={() => ui.revoke(device.id)} aria-expanded={ui.selectedDevice === device.id}>{ui.activeDevice === device.id ? '正在处理…' : '解除连接'}</button>
        </div>
        {ui.selectedDevice === device.id && <div className={styles.confirmation} role="group" aria-label={`确认解除 ${device.name} · ${device.shortId}`} tabIndex={-1} ref={ui.setConfirmationEl}>
          <p className={styles.confirmTitle}>{device.pending.blocked ? '该连接还有待处理任务' : '确认解除此连接？'}</p>
          {device.pending.jobs.length > 0 && <ul className={styles.blockers} aria-label="该连接的关联任务">{device.pending.jobs.map(job => <li key={`${job.id}:${job.attempt}`}><strong>{job.title || '未命名任务'}</strong><span>{job.phaseLabel} · {job.id.slice(-8)}</span></li>)}</ul>}
          {device.pending.count > device.pending.jobs.length && <p>另有 {device.pending.count - device.pending.jobs.length} 项关联任务，解除将一并处理。</p>}
          {device.pending.blocked && !device.pending.jobs.length && <p>任务详情尚未读取。普通解除不会强制停止任务；可稍后重试，或明确选择停止关联任务。</p>}
          <p className={styles.disconnectNotice}>{device.pending.blocked ? '停止并解除会结束这条连接的本站任务等待，并停止新领取。' : '解除后，这条连接将停止接收新任务。'}已受理的上游生成可能继续，原任务与会话记录仍保留。</p>
          <div className={styles.confirmActions}><button type="button" disabled={ui.busy} onClick={ui.cancelDisconnect}>取消</button><button type="button" disabled={ui.busy || device.pending.blocked} aria-busy={ui.activeDevice === device.id} onClick={() => ui.confirmDisconnect(false)}>{ui.activeDevice === device.id ? '正在处理…' : '确认解除连接'}</button>{device.pending.blocked && <button type="button" className={styles.stopDisconnect} disabled={ui.busy} aria-busy={ui.activeDevice === device.id} onClick={() => ui.confirmDisconnect(true)}>{ui.activeDevice === device.id ? '正在处理…' : '停止关联任务并解除'}</button>}</div>
        </div>}
        {ui.deviceFeedback?.id === device.id && <p id={`canvas-connection-feedback-${device.id}`} className={styles.deviceFeedback} data-tone={ui.deviceFeedback.tone} role={ui.deviceFeedback.tone === 'error' ? 'alert' : 'status'} aria-live="polite" tabIndex={-1}>{ui.deviceFeedback.message}</p>}
      </article>) : <p>尚未连接客户端。下载其中一种，或分别连接两种执行方式。</p>}</div>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="canvas-video-pairing">连接信息 · 5 分钟有效，仅使用一次</label><textarea id="canvas-video-pairing" readOnly value={ui.connection} rows={3} /><button type="button" onClick={ui.copyPairing}>复制连接信息</button></div>}
      <footer><button type="button" disabled={ui.busy} onClick={ui.createPairing}>{ui.pairing ? '重新创建连接码' : '创建连接码'}</button><button type="button" onClick={ui.onClose}>完成</button></footer>
    </section>
  </div>
}
