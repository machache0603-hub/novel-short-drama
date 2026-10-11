import { useState } from 'react'
import { MAX_NODE_PORTS } from './nodePorts'
import type { NodePortView, PortDirection } from './types'
import { usePortName } from './usePortName'

export const CUSTOM_PORT_NAME = 'custom'

// 选择名称只改变显示标签，不改变接口 ID、连接方向或输入输出内容。
export function portNameOptions(direction: PortDirection, ports: Pick<NodePortView, 'name'>[], current: string) {
  const label = direction === 'input' ? '输入' : '输出'
  const names = [label, ...Array.from({ length: MAX_NODE_PORTS }, (_, i) => `${label}${i + 1}`), ...ports.map((port) => port.name), current]
  return [...new Set(names.filter(Boolean))].map((name) => ({ value: `name:${name}`, label: name }))
}

export function usePortNamePicker(name: string, direction: PortDirection, ports: NodePortView[], onRename: (name: string) => void) {
  const [custom, setCustom] = useState(false)
  const editor = usePortName(name, (value) => { onRename(value); setCustom(false) })
  const options = portNameOptions(direction, ports, name)
  function choose(value: string) {
    if (value === CUSTOM_PORT_NAME) { setCustom(true); return }
    const option = options.find((item) => item.value === value)
    if (!option) return
    setCustom(false)
    editor.select(option.label)
  }
  return { ...editor, options, choose, custom, selected: custom ? CUSTOM_PORT_NAME : `name:${name}` }
}
