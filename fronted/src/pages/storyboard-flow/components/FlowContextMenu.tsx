import CanvasCreateMenu from './CanvasCreateMenu'
import CanvasClassification from './CanvasClassification'
import type { CanvasClassificationTools } from '../logic/canvasClassification'
import EdgeCutButton from './EdgeCutButton'
import type { KeyboardEvent } from 'react'
import type { ApiTemplate } from '../../../api/workflow'
import type { ImageTaskPreset } from '../../../api/taskDefaults'
import type { CtxMenuState, NodeRole } from '../logic/types'
import { stopContextMenu } from '../logic/useFlowContextMenu'
import { FlowIcon, IconRegenerate, IconTrash } from './FlowIcons'
import styles from '../styles/contextMenu.module.css'

interface FlowContextMenuProps {
  menu: CtxMenuState | null
  classification?: CanvasClassificationTools
  onGroup?: () => void
  onUndo?: () => void
  onRedo?: () => void
  canUndo?: boolean
  canRedo?: boolean
  templates: ApiTemplate[]
  setMenuEl: (el: HTMLDivElement | null) => void
  onMenuKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  canResume: boolean
  canRun: boolean
  canViewMedia: boolean
  canDownloadMedia: boolean
  downloadBusy?: boolean
  videoRunLabel: string
  onViewMedia: () => void
  onDownloadImage: () => void
  onRunNode: () => void
  onAddBlank: (kind: NodeRole) => void
  imagePresets: ImageTaskPreset[]
  onAddImagePreset: (id: string | null) => void
  onResume: () => void
  onAddTemplate: (tpl: ApiTemplate) => void
  onUploadImages: () => void
  onAiPolish: () => void
  onAiCreateNodes: () => void
  onEditNode: () => void
  onUseTemplate: () => void
  onDeleteTemplate: () => void
  onRename: () => void
  onSmartRename: () => void
  canSmartRename: boolean
  onSaveTemplate: () => void
  onDuplicate: () => void
  onDelete: () => void
  onDeletePort: () => void
  onDeleteEdge: () => void
}

export default function FlowContextMenu({
  menu,
  classification, onGroup,
  templates, onUndo, onRedo, canUndo, canRedo,
  setMenuEl,
  onMenuKeyDown,
  canResume,
  canRun,
  canViewMedia,
  canDownloadMedia, downloadBusy,
  videoRunLabel = '生成视频',
  onViewMedia, onDownloadImage,
  onRunNode,
  onAddBlank,
  imagePresets, onAddImagePreset,
  onResume,
  onAddTemplate,
  onUploadImages,
  onAiPolish,
  onAiCreateNodes,
  onEditNode,
  onUseTemplate,
  onDeleteTemplate,
  onRename,
  onSmartRename,
  canSmartRename,
  onSaveTemplate,
  onDuplicate,
  onDelete,
  onDeletePort,
  onDeleteEdge,
}: FlowContextMenuProps) {
  if (!menu) return null
  if (menu.kind === 'edge' && menu.edgeAction === 'cut') return <EdgeCutButton setMenuEl={setMenuEl} onKeyDown={onMenuKeyDown} onDelete={onDeleteEdge} />
  return (
    <div className={styles.menu} data-kind={menu.kind} ref={setMenuEl} role="menu" aria-label={menu.title} onContextMenu={stopContextMenu} onKeyDown={onMenuKeyDown}>
      <div className={styles.caption} title={menu.title}>
        {menu.kind === 'node' ? '任务 · ' : menu.kind === 'template' ? '模板 · ' : ''}{menu.title}
      </div>
      {classification && classification.imageCount > 0 && <><CanvasClassification tools={classification} /><div className={styles.sep} /></>}
      {menu.kind === 'selection' ? (
        <>
          <button role="menuitem" onClick={onGroup} disabled={!classification?.enabled}><FlowIcon name="custom" />创建分组</button>
          <button role="menuitem" disabled={!canRedo} onClick={onRedo}><span className={styles.createIcon}>↷</span>重做<span className={styles.shortcut}>Ctrl+Shift+Z</span></button>
          <button role="menuitem" disabled={!canUndo} onClick={onUndo}><span className={styles.createIcon}>↶</span>撤销<span className={styles.shortcut}>Ctrl+Z</span></button>
        </>
      ) : menu.kind === 'edge' ? (
        <button role="menuitem" className={styles.danger} onClick={onDeleteEdge}><IconTrash />删除连线</button>
      ) : menu.kind === 'port' ? (
        <>
          <button role="menuitem" className={styles.danger} disabled={!menu.port?.connectionCount} onClick={onDeletePort}>
            <IconTrash />断开此侧连线
          </button>
          <p className={styles.portHint}>{menu.port?.connectionCount ? `断开 ${menu.port.connectionCount} 条相关连线` : '当前连接点尚未连接'}<span>断开后可用 Ctrl+Z 撤销</span></p>
        </>
      ) : menu.kind === 'canvas' ? (
        <>
          <CanvasCreateMenu onAdd={onAddBlank} imagePresets={imagePresets} onAddImagePreset={onAddImagePreset} />
          <button role="menuitem" className={styles.aiItem} onClick={onUploadImages}><FlowIcon name="image" />上传素材</button>
          <div className={styles.sep} />
          <button role="menuitem" disabled={!canRedo} onClick={onRedo}><span className={styles.createIcon}>↷</span>重做<span className={styles.shortcut}>Ctrl+Shift+Z</span></button>
          <button role="menuitem" disabled={!canUndo} onClick={onUndo}><span className={styles.createIcon}>↶</span>撤销<span className={styles.shortcut}>Ctrl+Z</span></button>
          {templates.length > 0 && (
            <>
              <div className={styles.groupLabel}>我的模板</div>
              <div className={styles.tplList}>
                {templates.map((tpl) => (
                  <button key={tpl.id} role="menuitem" onClick={() => onAddTemplate(tpl)}>
                    <FlowIcon name={tpl.icon} />
                    {tpl.title}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      ) : menu.kind === 'template' ? (
        <>
          <button role="menuitem" onClick={onUseTemplate}>
            <FlowIcon name="custom" />
            添加到画布
          </button>
          <div className={styles.sep} />
          <button role="menuitem" className={styles.danger} onClick={onDeleteTemplate}>
            <span aria-hidden="true">✕</span>
            删除模板
          </button>
        </>
      ) : (menu.imageDisplayOnly || menu.mediaDisplayOnly) ? (
        <>
          <button role="menuitem" onClick={onRename}><FlowIcon name="custom" />重命名</button>
          <button role="menuitem" onClick={onViewMedia} disabled={!canViewMedia}><FlowIcon name="image" />预览素材</button>
          <button role="menuitem" onClick={onDuplicate}><FlowIcon name="custom" />复制副本</button>
          <button role="menuitem" onClick={onDownloadImage} disabled={!canDownloadMedia || downloadBusy}><FlowIcon name="output" />素材另存为…</button>
          <div className={styles.sep} />
          <button role="menuitem" disabled={!canRedo} onClick={onRedo}><span className={styles.createIcon}>↷</span>重做<span className={styles.shortcut}>Ctrl+Shift+Z</span></button>
          <button role="menuitem" disabled={!canUndo} onClick={onUndo}><span className={styles.createIcon}>↶</span>撤销<span className={styles.shortcut}>Ctrl+Z</span></button>
          <div className={styles.sep} />
          <button role="menuitem" className={styles.danger} onClick={onDelete}><IconTrash />删除素材</button>
        </>
      ) : menu.nodeRole === 'image' || menu.nodeRole === 'video' ? (
        <>
          <button role="menuitem" onClick={onRename}><FlowIcon name="custom" />重命名</button>
          <button role="menuitem" onClick={onSmartRename} disabled={!canSmartRename} title="按当前提示词中的场景、人物或道具名称命名"><FlowIcon name="custom" />智能命名</button>
          <button role="menuitem" onClick={onViewMedia} disabled={!canViewMedia} title={canViewMedia ? '原比例查看媒体' : '请先添加媒体或生成视频'}>
            <FlowIcon name={menu.nodeRole === 'image' ? 'image' : 'shot'} />
            {menu.nodeRole === 'image' ? '查看图片' : '查看视频'}
          </button>
          <button role="menuitem" onClick={onEditNode}>
            <FlowIcon name="custom" />
            {menu.nodeRole === 'image' ? '编辑图片' : '编辑视频（输入 / 参数）'}
          </button>
          <button role="menuitem" onClick={onDownloadImage} disabled={!canDownloadMedia || downloadBusy}><FlowIcon name="output" />素材另存为…</button>
          {menu.nodeRole === 'video' && <>
            <div className={styles.sep} />
            <button role="menuitem" onClick={onRunNode} disabled={!canRun} title="在当前视频块生成并保留已有结果，仅运行当前任务；可能产生模型费用">
              <IconRegenerate />{videoRunLabel}（仅当前任务）
            </button>
            <button role="menuitem" onClick={onResume} disabled={!canResume}>
              <FlowIcon name="output" />重跑当前及下游
            </button>
          </>}
          <button role="menuitem" onClick={onDuplicate}>
            <FlowIcon name="custom" />复制任务块
          </button>
          <div className={styles.sep} />
          <button role="menuitem" className={styles.danger} onClick={onDelete}>
            <span aria-hidden="true">✕</span>删除任务块
          </button>
        </>
      ) : (
        <>
          <button role="menuitem" className={styles.aiItem} onClick={onAiPolish}>
            <span className={styles.aiMark}>AI</span>
            AI 润色输入…
          </button>
          {(!menu.nodeRole || menu.nodeRole === 'work' || menu.nodeRole === 'universal') && <button role="menuitem" className={styles.aiItem} onClick={onAiCreateNodes}>
            <span className={styles.aiMark}>AI</span>
            AI 创建任务块…
          </button>}
          <div className={styles.sep} />
          <button role="menuitem" onClick={onEditNode}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m10.8 2.8 2.4 2.4L6 12.4l-3 .6.6-3z" />
            </svg>
            编辑任务
          </button>
          <button role="menuitem" onClick={onRename}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 12.5h11M4 9.5 9.5 4l2.5 2.5L6.5 12H4z" />
            </svg>
            重命名
          </button>
          <button role="menuitem" onClick={onSmartRename} disabled={!canSmartRename} title="按当前正文中的场景、人物或道具名称命名"><FlowIcon name="custom" />智能命名</button>
          <button role="menuitem" onClick={onSaveTemplate}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2.5v7M5 6.5 8 9.5l3-3M3 11.5v2h10v-2" />
            </svg>
            存为模板
          </button>
          <button role="menuitem" onClick={onResume} disabled={!canResume} title={canResume ? '重跑此任务及其下游节点' : '需要已有运行记录，且当前未在运行'}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3" />
            </svg>
            从此节点续跑
          </button>
          <button role="menuitem" onClick={onDuplicate}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="5" width="8" height="8" rx="1.5" />
              <path d="M11 5V4a1.5 1.5 0 0 0-1.5-1.5h-5A1.5 1.5 0 0 0 3 4v5A1.5 1.5 0 0 0 4.5 10.5H5" />
            </svg>
            复制节点
          </button>
          <div className={styles.sep} />
          <button role="menuitem" className={styles.danger} onClick={onDelete}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M5 4.5l.5 8a1 1 0 0 0 1 .9h3a1 1 0 0 0 1-.9l.5-8" />
            </svg>
            删除节点
          </button>
        </>
      )}
    </div>
  )
}
