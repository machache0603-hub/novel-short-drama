import type { KeyboardEvent, ReactNode } from 'react'

// DOM 回调句柄以窄化 props 接收，避免把控制器对象当作 ref 使用。
export function AccountTrigger({ setEl, className, label, expanded, onClick, children }: { setEl: (el: HTMLButtonElement | null) => void; className: string; label: string; expanded: boolean; onClick: () => void; children: ReactNode }) {
  return <button ref={setEl} type="button" className={className} onClick={onClick} aria-label={label} aria-haspopup="menu" aria-expanded={expanded} aria-controls="agent-account-menu">{children}</button>
}
export function AccountMenu({ setEl, className, onKey, children }: { setEl: (el: HTMLDivElement | null) => void; className: string; onKey: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  return <div ref={setEl} id="agent-account-menu" className={className} role="menu" aria-label="账户菜单" onKeyDown={onKey}>{children}</div>
}
export function AccountDialog({ setEl, className, title, onKey, children }: { setEl: (el: HTMLElement | null) => void; className: string; title: string; onKey: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  return <section ref={setEl} className={className} role="dialog" aria-modal="true" aria-label={title} onKeyDown={onKey}>{children}</section>
}
