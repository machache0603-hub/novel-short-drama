import { memo } from 'react'
import { equalEdgeLine, useEdgeLine, type EdgeLineProps } from '../logic/useEdgeLine'
import styles from '../styles/canvas.module.css'

export default memo(function EdgeLine(props: EdgeLineProps) {
  const { setEdgeEl, onMouseDown, onClick, openMenu, onKeyDown } = useEdgeLine(props)
  return (
    <g ref={setEdgeEl} data-edge-index={props.index} role="button" tabIndex={0} aria-label={props.edge.version ? '视频版本连线' : '任务连线'} aria-haspopup="menu" onMouseDown={onMouseDown} onClick={onClick} onContextMenu={openMenu} onKeyDown={onKeyDown}>
      {props.edge.version && <title>视频版本关联：沿用生成时的输入与参考图</title>}
      <path className={styles.edgeHit} d={props.edge.d} />
      <path className={[styles.edge, props.edge.version ? styles.edgeVersion : '', props.edge.kind === 'active' || props.edge.inputHighlighted ? styles.edgeActive : '', props.edge.kind === 'done' && !props.edge.inputHighlighted ? styles.edgeDone : '', props.edge.selected ? styles.edgeSelected : ''].join(' ')} d={props.edge.d} />
    </g>
  )
}, equalEdgeLine)
