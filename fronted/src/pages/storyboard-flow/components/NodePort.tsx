import type { MouseEvent } from 'react'
import type { NodePortView, PortDirection } from '../logic/types'
import { useNodePort, type PortContextMenuHandler } from '../logic/useNodePort'
import styles from '../styles/nodePort.module.css'

interface Props { nodeId: string; port: NodePortView; direction: PortDirection; laneSize: number; onStart: (event: MouseEvent, id: string, portId: string) => void; onOpenMenu: PortContextMenuHandler }

export default function NodePort({ nodeId, port, direction, laneSize, onStart, onOpenMenu }: Props) {
  const { setPortEl, onMouseMove, onMouseLeave, onMouseDown, onContextMenu, onKeyDown, onDoubleClick, title, side } = useNodePort(nodeId, port, direction, onStart, onOpenMenu, laneSize)
  return <span ref={setPortEl} className={`${styles.port} ${styles[direction]} ${styles[side]}`} data-canvas-port="true" data-port-side={side} data-port-id={port.id} data-connected={port.connections.length > 0} title={title} role="button" tabIndex={0} aria-label={title} aria-haspopup="menu" onMouseMove={onMouseMove} onMouseLeave={onMouseLeave} onMouseDown={onMouseDown} onContextMenu={onContextMenu} onKeyDown={onKeyDown} onDoubleClick={onDoubleClick} />
}
