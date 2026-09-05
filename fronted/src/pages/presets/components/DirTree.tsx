import type { ApiDirNode } from '../../../api/asset'
import styles from '../styles/presets.module.css'

interface DirTreeProps {
  nodes: ApiDirNode[]
  depth: number
  selected: string // 当前选中的目录路径
  expanded: ReadonlySet<string>
  onToggle: (path: string) => void
  onSelect: (path: string) => void
}

// 递归目录树:可展开逐层浏览,点目录名即选中该目录(含各级子目录)。
export default function DirTree({ nodes, depth, selected, expanded, onToggle, onSelect }: DirTreeProps) {
  return (
    <>
      {nodes.map((n) => {
        const hasChildren = n.children.length > 0
        const isOpen = expanded.has(n.path)
        return (
          <div key={n.path}>
            <div
              className={`${styles.dirTreeRow} ${selected === n.path ? styles.dirTreeSel : ''}`}
              style={{ paddingLeft: `${6 + depth * 15}px` }}
            >
              <button
                className={styles.dirTreeCaret}
                disabled={!hasChildren}
                aria-label={isOpen ? '收起' : '展开'}
                onClick={() => onToggle(n.path)}
              >
                {hasChildren ? (isOpen ? '▾' : '▸') : '·'}
              </button>
              <button className={styles.dirTreeName} title={n.path} onClick={() => onSelect(n.path)}>
                {n.name}
                <em>{n.count}</em>
              </button>
            </div>
            {hasChildren && isOpen && (
              <DirTree
                nodes={n.children}
                depth={depth + 1}
                selected={selected}
                expanded={expanded}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            )}
          </div>
        )
      })}
    </>
  )
}
