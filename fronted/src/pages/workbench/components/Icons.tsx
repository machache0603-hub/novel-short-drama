import type { ReactNode } from 'react'

interface IconProps {
  className?: string
}

function Base({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function IconLocal({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="2" y="3" width="12" height="8" rx="1.5" />
      <path d="M5.5 13.5h5" />
    </Base>
  )
}

export function IconServer({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M4.5 12.5a3 3 0 0 1-.4-6A4 4 0 0 1 12 6.6a2.8 2.8 0 0 1-.6 5.9z" />
    </Base>
  )
}

export function IconFolder({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h2.3L7.8 4h4.2A1.5 1.5 0 0 1 13.5 5.5v6A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5z" />
    </Base>
  )
}

export function IconFolderPlus({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h2.3L7.8 4h4.2A1.5 1.5 0 0 1 13.5 5.5v6A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M8 7v3.4M6.3 8.7h3.4" />
    </Base>
  )
}

export function IconFile({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3" />
    </Base>
  )
}

export function IconFilePlus({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3M6.5 9.5h3M8 8v3" />
    </Base>
  )
}

export function IconSearch({ className }: IconProps) {
  return (
    <Base className={className}>
      <circle cx="7" cy="7" r="4.2" />
      <path d="m10.4 10.4 3 3" />
    </Base>
  )
}

export function IconChevron({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M5.5 3 10 8l-4.5 5" />
    </Base>
  )
}

export function IconClose({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" />
    </Base>
  )
}

export function IconUndo({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M6.5 3.5 3 7l3.5 3.5" />
      <path d="M3 7h6a4 4 0 0 1 0 8H7" />
    </Base>
  )
}

export function IconRedo({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M9.5 3.5 13 7l-3.5 3.5" />
      <path d="M13 7H7a4 4 0 0 0 0 8h2" />
    </Base>
  )
}

export function IconUl({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M6 4h7M6 8h7M6 12h7" />
      <circle cx="3" cy="4" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="3" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="3" cy="12" r="0.9" fill="currentColor" stroke="none" />
    </Base>
  )
}

export function IconOl({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
      <path d="M2.5 3l1-.6V6M2.3 10.8c.2-.5.8-.9 1.4-.6.6.3.6 1 .2 1.4L2.3 13h2" />
    </Base>
  )
}

export function IconTodo({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="2" y="2.5" width="5" height="5" rx="1.2" />
      <path d="m3.4 5 1 1 1.6-1.8M9.5 5h4M9.5 11h4" />
      <rect x="2" y="8.5" width="5" height="5" rx="1.2" />
    </Base>
  )
}

export function IconLink({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M6.5 9.5 9.5 6.5" />
      <path d="M7.5 4.7 9 3.2a2.5 2.5 0 0 1 3.6 3.6L11 8.3M8.5 11.3 7 12.8a2.5 2.5 0 0 1-3.6-3.6L4.9 7.7" />
    </Base>
  )
}

export function IconImage({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <circle cx="6" cy="6.5" r="1.1" />
      <path d="m3.5 11.5 3-3 2.5 2.5 2-2 2.5 2.5" />
    </Base>
  )
}

export function IconHr({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M2.5 8h11" />
    </Base>
  )
}

export function IconOutline({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3 4h10M3 8h7M3 12h9" />
    </Base>
  )
}

export function IconClock({ className }: IconProps) {
  return (
    <Base className={className}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.4 1.6" />
    </Base>
  )
}

export function IconCheck({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="m3.5 8.5 3 3 6-6.5" />
    </Base>
  )
}

export function IconPencil({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="m10.8 2.8 2.4 2.4L6 12.4l-3 .6.6-3z" />
    </Base>
  )
}

// IconBraces 花括号(格式化 JSON)
export function IconBraces({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M6.5 2.5c-1.6 0-2.4.7-2.4 2.1v1.6c0 1-.5 1.6-1.6 1.8 1.1.2 1.6.8 1.6 1.8v1.6c0 1.4.8 2.1 2.4 2.1" />
      <path d="M9.5 2.5c1.6 0 2.4.7 2.4 2.1v1.6c0 1 .5 1.6 1.6 1.8-1.1.2-1.6.8-1.6 1.8v1.6c0 1.4-.8 2.1-2.4 2.1" />
    </Base>
  )
}

// IconLineNums 行号(左列数字点 + 右列文本行)
export function IconLineNums({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3 4h1.5" />
      <path d="M3 8h1.5" />
      <path d="M3 12h1.5" />
      <path d="M7.5 4h6" />
      <path d="M7.5 8h6" />
      <path d="M7.5 12h6" />
    </Base>
  )
}

// IconHighlight 字词高亮(荧光笔)
export function IconHighlight({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="m9.6 2.9 3.5 3.5-6 6-4.1.6.6-4.1z" />
      <path d="M2.5 14.5h11" />
    </Base>
  )
}

// IconMark 正文标记(书签)
export function IconMark({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M4 2.5h8v11l-4-3-4 3z" />
    </Base>
  )
}

export function IconTrash({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M5 4.5l.5 8a1 1 0 0 0 1 .9h3a1 1 0 0 0 1-.9l.5-8" />
    </Base>
  )
}
