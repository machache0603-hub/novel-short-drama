import type { NodePortView, NodeView, PortDirection, PortSide } from '../logic/types'
import { PORT_SIDES } from '../logic/nodePorts'
import { CUSTOM_PORT_NAME, usePortNamePicker } from '../logic/usePortNamePicker'
import styles from '../styles/nodePortSettings.module.css'

interface Handlers {
  onRename: (id: string, direction: PortDirection, portId: string, name: string) => void
  onRemove: (id: string, direction: PortDirection, portId: string) => void
  onSideChange: (id: string, direction: PortDirection, portId: string, side: PortSide) => void
}
interface Props extends Handlers { node: NodeView; selectNames?: boolean }

export default function NodePortSettings({ node, selectNames = false, onRename, onRemove, onSideChange }: Props) {
  return (
    <section className={`${styles.section} ${selectNames ? styles.compact : ''}`}>
      <h3>连接点 · 输入 / 输出接口</h3>
      {selectNames ? <p>输入接收上游输出，修改接口名称或位置不会断开连线。</p> : <><p>每个连接点都可放在上、下、左、右任意一边。圆形为输入，方形为输出；调整位置不会断开已有连线。</p><p>输入接收相连任务的输出。</p></>}
      <div className={styles.columns}>
        <PortList nodeId={node.id} direction="input" ports={node.inputPorts} selectNames={selectNames} onRename={onRename} onRemove={onRemove} onSideChange={onSideChange} />
        <PortList nodeId={node.id} direction="output" ports={node.outputPorts} selectNames={selectNames} onRename={onRename} onRemove={onRemove} onSideChange={onSideChange} />
      </div>
      <small>删除接口会断开相关连线，可用 Ctrl+Z 撤销。接口名称也可悬停画布连接点查看。</small>
    </section>
  )
}

interface ListProps extends Handlers { nodeId: string; direction: PortDirection; ports: NodePortView[]; selectNames: boolean }

function PortList({ nodeId, direction, ports, selectNames, onRename, onRemove, onSideChange }: ListProps) {
  return (
    <div className={styles.list}>
      <div className={styles.head}>
        <b>{direction === 'input' ? '输入接口（圆形）' : '输出接口（方形）'}</b>
      </div>
      {ports.length === 0 && <p>暂无{direction === 'input' ? '输入' : '输出'}接口。</p>}
      {ports.map((port) => <PortRow key={port.id} port={port} ports={ports} selectNames={selectNames} direction={direction} onRename={(name) => onRename(nodeId, direction, port.id, name)} onRemove={() => onRemove(nodeId, direction, port.id)} onSideChange={(side) => onSideChange(nodeId, direction, port.id, side)} />)}
    </div>
  )
}

interface RowProps { port: NodePortView; ports: NodePortView[]; selectNames: boolean; direction: PortDirection; onRename: (name: string) => void; onRemove: () => void; onSideChange: (side: PortSide) => void }

function PortRow({ port, ports, selectNames, direction, onRename, onRemove, onSideChange }: RowProps) {
  const { value, change, commit, onKeyDown, selected, options, choose, custom } = usePortNamePicker(port.name, direction, ports, onRename)
  return (
    <div className={styles.row}>
      <div className={styles.controls}>
        <div className={styles.fields}>
          {selectNames ? <span className={styles.selectWrap}>
            <select className={styles.selectControl} aria-label={`${direction === 'input' ? '输入' : '输出'}接口名称 ${port.name}`} title={port.name} value={selected} onChange={(e) => choose(e.target.value)}>
              {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
              <option value={CUSTOM_PORT_NAME}>自定义名称…</option>
            </select>
            <SelectChevron />
          </span> : <input aria-label={`${direction === 'input' ? '输入' : '输出'}接口名称 ${port.name}`} value={value} maxLength={40} onChange={(e) => change(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} />}
        </div>
        <label className={styles.placement}>
          <span>连接点位置</span>
          <span className={styles.selectWrap}>
            <select className={styles.selectControl} aria-label={`${direction === 'input' ? '输入' : '输出'}接口 ${port.name} 的位置`} value={port.side} onChange={(e) => onSideChange(e.target.value as PortSide)}>
              {PORT_SIDES.map((side) => <option key={side.value} value={side.value}>{side.label}</option>)}
            </select>
            <SelectChevron />
          </span>
        </label>
        <button className={styles.remove} aria-label={`删除${direction === 'input' ? '输入' : '输出'}接口 ${port.name}`} onClick={onRemove}>删除</button>
      </div>
      {selectNames && custom && <label className={styles.customName}><span>自定义名称</span><input aria-label={`自定义${direction === 'input' ? '输入' : '输出'}接口名称`} value={value} maxLength={40} autoFocus onChange={(e) => change(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} /></label>}
      {port.connections.length ? <ul>{port.connections.map((label, index) => <li key={index}>{direction === 'input' ? '来自：' : '连接到：'}{label}</li>)}</ul> : <small>未连接</small>}
    </div>
  )
}

function SelectChevron() {
  return <svg className={styles.selectChevron} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 6.25 3.5 3.5 3.5-3.5" /></svg>
}
