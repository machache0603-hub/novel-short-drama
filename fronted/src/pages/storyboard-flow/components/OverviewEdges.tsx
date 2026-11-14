import type { EdgeView } from '../logic/types'
import { useOverviewEdges } from '../logic/useOverviewEdges'
import styles from '../styles/canvas.module.css'

export default function OverviewEdges({ edges }: { edges: { edge: EdgeView; index: number }[] }) {
  const { groups, setEdgesEl } = useOverviewEdges(edges)
  return <g ref={setEdgesEl} aria-hidden="true">{groups.map(group => <path key={group.key} data-overview-edge={group.key} d={group.d} className={[styles.edge, styles.overviewEdge, group.version ? styles.edgeVersion : '', group.kind === 'active' ? styles.edgeActive : '', group.kind === 'done' ? styles.edgeDone : '', group.selected ? styles.edgeSelected : ''].join(' ')} />)}</g>
}
