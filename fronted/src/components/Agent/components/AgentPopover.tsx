import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'

// DOM 回调句柄以窄化 props 接收，避免把控制器对象当作 ref 使用；data-agent-popover 用于判断点击是否在菜单外。
export function PopoverTrigger({ name, setEl, className, label, title, expanded, disabled, onClick, children }: { name: string; setEl?: (el: HTMLButtonElement | null) => void; className: string; label: string; title?: string; expanded: boolean; disabled?: boolean; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return <button ref={setEl} type="button" className={className} aria-label={label} title={title ?? label} aria-haspopup="menu" aria-expanded={expanded} disabled={disabled} onClick={onClick} data-agent-popover={name}>{children}</button>
}
export function PopoverMenu({ name, setEl, className, label, onKey, children }: { name: string; setEl: (el: HTMLDivElement | null) => void; className: string; label: string; onKey: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  return <div ref={setEl} className={className} role="menu" aria-label={label} onKeyDown={onKey} data-agent-popover={name}>{children}</div>
}
