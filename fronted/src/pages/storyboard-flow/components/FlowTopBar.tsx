import type { FlowController } from '../logic/useStoryboardFlow'
import { IconPlay, IconSave, IconStop } from './FlowIcons'
import styles from '../styles/topBar.module.css'

interface FlowTopBarProps {
  flow: FlowController
}

export default function FlowTopBar({ flow }: FlowTopBarProps) {
  return (
    <div className={styles.bar}>
      <select
        className={styles.wfSel}
        aria-label="切换工作流"
        value={flow.wfId}
        onChange={(e) => flow.onWfSelect(e.target.value)}
      >
        {flow.wfList.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name || '未命名工作流'}
          </option>
        ))}
        <option value="__new__">＋ 新建工作流…</option>
      </select>
      <input
        className={styles.name}
        value={flow.wfName}
        aria-label="工作流名称"
        onChange={(e) => flow.setWfName(e.target.value)}
      />
      <button
        className={`${styles.iconBtn} ${flow.delArmed ? styles.danger : ''}`}
        title={flow.delArmed ? '再点一次确认删除该工作流' : '删除当前工作流(需点两次确认)'}
        aria-label="删除当前工作流"
        onClick={flow.deleteWorkflowClick}
      >
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.8 9.5h6.4L12 4M6.5 7v4M9.5 7v4" />
        </svg>
        {flow.delArmed && '确认删除?'}
      </button>
      <span className={styles.sep} />
      <span
        className={`${styles.state} ${flow.runStatus === 'running' ? styles.stateRunning : ''} ${flow.runStatus === 'done' ? styles.stateDone : ''}`}
      >
        <span className={styles.dot} />
        {flow.wfStateText}
      </span>
      <span className={styles.flex} />
      <button className={styles.btn} title="配置可用的 AI 模型(平台 / 自定义)" onClick={flow.openModelDialog}>
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M5.5 8h5M8 5.5v5" />
        </svg>
        模型
      </button>
      <button
        className={styles.iconBtn}
        title={flow.sidebarOpen ? '隐藏节点库侧栏' : '显示节点库侧栏'}
        aria-label={flow.sidebarOpen ? '隐藏节点库侧栏' : '显示节点库侧栏'}
        aria-pressed={flow.sidebarOpen}
        onClick={flow.toggleSidebar}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <path d="M6 3v10" />
        </svg>
      </button>
      <button
        className={styles.iconBtn}
        title={flow.drawerVisible ? '隐藏底部面板' : '显示底部面板(记忆池 / 日志)'}
        aria-label={flow.drawerVisible ? '隐藏底部面板' : '显示底部面板'}
        aria-pressed={flow.drawerVisible}
        onClick={flow.toggleDrawerVisible}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <path d="M2 10h12" />
        </svg>
      </button>
      <span className={styles.sep} />
      <button className={styles.btn} disabled={flow.saving} onClick={flow.onSave}>
        <IconSave />
        保存
      </button>
      <button className={styles.btn} disabled={flow.runStatus !== 'running'} onClick={flow.onStop}>
        <IconStop />
        停止
      </button>
      <button className={`${styles.btn} ${styles.primary}`} disabled={flow.runStatus === 'running'} onClick={flow.onRun}>
        <IconPlay />
        运行工作流
      </button>
    </div>
  )
}
