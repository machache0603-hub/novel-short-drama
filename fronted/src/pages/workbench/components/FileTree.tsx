import type { WorkbenchController } from '../logic/useWorkbench'
import type { TreeNode } from '../logic/types'
import { IconChevron, IconFile, IconFolder, IconFolderPlus } from './Icons'
import styles from '../styles/fileTree.module.css'

interface FileTreeProps {
  wb: WorkbenchController
}

interface TreeRowsProps {
  nodes: TreeNode[]
  wb: WorkbenchController
}

function TreeRows({ nodes, wb }: TreeRowsProps) {
  return (
    <>
      {nodes.map((node) => (
        <div key={node.path}>
          <div
            className={[
              styles.row,
              node.path === wb.activePathInTree ? styles.active : '',
              wb.dirtyPaths.has(node.path) ? styles.dirty : '',
            ].join(' ')}
            role="treeitem"
            tabIndex={0}
            onClick={() => wb.onNodeClick(node)}
            onKeyDown={(e) => wb.onNodeKeyDown(e, node)}
            onContextMenu={(e) => wb.openCtxMenu(e, node)}
          >
            {node.type === 'dir' ? (
              <IconChevron
                className={`${styles.chev} ${wb.isExpanded(node.path) ? styles.chevOpen : ''}`}
              />
            ) : (
              <span className={styles.chevSpacer} />
            )}
            {node.type === 'dir' ? (
              <IconFolder className={styles.nodeIcon} />
            ) : (
              <IconFile className={styles.nodeIcon} />
            )}
            {wb.renamingPath === node.path ? (
              <input
                className={styles.renameInput}
                defaultValue={node.name}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => wb.onRenameKeyDown(e, node)}
                onBlur={(e) => wb.onRenameBlur(e, node)}
              />
            ) : (
              <span className={styles.name}>{node.name}</span>
            )}
            <span className={styles.dirtyDot} />
          </div>
          {node.type === 'dir' && wb.isExpanded(node.path) && (
            <div className={styles.children}>
              <TreeRows nodes={node.children ?? []} wb={wb} />
            </div>
          )}
        </div>
      ))}
    </>
  )
}

export default function FileTree({ wb }: FileTreeProps) {
  if (wb.source === 'local' && !wb.hasProvider) {
    return (
      <div className={styles.empty}>
        <IconFolderPlus className={styles.emptyIcon} />
        <p>打开本地文件夹开始编辑</p>
        <small>
          基于浏览器 File System Access API,文件只在本机读写、不会上传服务器。
          <br />
          目前支持 Chrome / Edge 桌面版。
        </small>
        <button className={styles.pickBtn} onClick={wb.pickFolder}>
          打开文件夹
        </button>
      </div>
    )
  }

  if (wb.treeLoading) {
    return (
      <div className={styles.loading}>
        <div className={styles.sk} />
        <div className={styles.sk} />
        <div className={styles.sk} />
        <div className={styles.sk} />
      </div>
    )
  }

  return (
    <div role="tree" aria-label="文件树">
      <div className={styles.head}>
        <IconFolder />
        <span className={styles.rootName}>{wb.rootName}</span>
        {wb.source === 'local' && (
          <button className={styles.repick} onClick={wb.pickFolder}>
            更换文件夹
          </button>
        )}
      </div>
      {wb.tree.length === 0 ? (
        <div className={styles.treeEmpty}>
          目录是空的。
          <br />
          用上方按钮新建第一个文件吧。
        </div>
      ) : (
        <TreeRows nodes={wb.tree} wb={wb} />
      )}
    </div>
  )
}
