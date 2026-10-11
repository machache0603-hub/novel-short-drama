import type { ReactNode } from 'react'

interface IconProps {
  className?: string
}

function Base({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width="15"
      height="15"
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

const SHAPES: Record<string, ReactNode> = {
  audio: <><path d="M6 11V3l7-1v8M6 5l7-1" /><ellipse cx="4" cy="12" rx="2" ry="1.5" /><ellipse cx="11" cy="11" rx="2" ry="1.5" /></>,
  input: (
    <>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3" />
    </>
  ),
  dedup: (
    <>
      <rect x="2.5" y="2.5" width="8" height="8" rx="1.5" />
      <path d="M6 13.5h7.5V6" />
    </>
  ),
  split: <path d="M8 2.5v4M8 6.5 4 10M8 6.5l4 3.5M4 10v3.5M12 10v3.5" />,
  scene: (
    <>
      <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" />
      <path d="M2.5 6.5h11M6 3.5v3" />
    </>
  ),
  shot: (
    <>
      <rect x="2" y="4.5" width="9" height="7" rx="1.5" />
      <path d="m11 7 3-1.8v5.6L11 9" />
    </>
  ),
  line: <path d="M3 3.5h10A1.5 1.5 0 0 1 14.5 5v5A1.5 1.5 0 0 1 13 11.5H7L4 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V5A1.5 1.5 0 0 1 3 3.5z" />,
  chara: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3.5 13.5a4.5 4.5 0 0 1 9 0" />
    </>
  ),
  merge: <path d="M3 3.5 8 8M3 12.5 8 8M8 8h5M11 5.5 13.5 8 11 10.5" />,
  output: <path d="M8 2.5v7M5 6.5 8 9.5l3-3M3 11.5v2h10v-2" />,
  custom: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.5v5M5.5 8h5" />
    </>
  ),
  image: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <circle cx="6" cy="6.5" r="1.2" />
      <path d="m2.5 11 3.5-3 3 2.5 2-1.5 2.5 2" />
    </>
  ),
}

// FlowIcon 按节点 icon 标识渲染对应图标
export function FlowIcon({ name, className }: { name: string; className?: string }) {
  return <Base className={className}>{SHAPES[name] ?? SHAPES.custom}</Base>
}

export function IconPlay({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M5 3.5v9l7-4.5z" />
    </Base>
  )
}

export function IconArrange({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="1" y="5.5" width="4" height="5" rx="1" />
      <rect x="11" y="1.5" width="4" height="5" rx="1" />
      <rect x="11" y="9.5" width="4" height="5" rx="1" />
      <path d="M5 8h3M8 4v8M8 4h3M8 12h3" />
    </Base>
  )
}

export function IconStop({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
    </Base>
  )
}

export function IconRegenerate({ className }: IconProps) {
  return <Base className={className}><path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3" /></Base>
}

export function IconSave({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3 3.5A1.5 1.5 0 0 1 4.5 2h6L13 4.5v8a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 12.5z" />
      <path d="M5.5 2v3h4V2M5.5 14v-4h5v4" />
    </Base>
  )
}

export function IconPlus({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M8 3.5v9M3.5 8h9" />
    </Base>
  )
}

export function IconMinus({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3.5 8h9" />
    </Base>
  )
}

export function IconFit({ className }: IconProps) {
  return (
    <Base className={className}>
      <rect x="3" y="3" width="10" height="10" rx="2" />
    </Base>
  )
}

export function IconMem({ className }: IconProps) {
  return (
    <Base className={className}>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </Base>
  )
}

export function IconLog({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M3 4h10M3 8h7M3 12h9" />
    </Base>
  )
}

export function IconHistory({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M2 7a6 6 0 1 1 1.5 5M2 3v4h4M8 4.5V8l2.5 1.5" />
    </Base>
  )
}

export function IconChevronUp({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M4 10l4-4 4 4" />
    </Base>
  )
}

export function IconEdit({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="m10.8 2.8 2.4 2.4L6 12.4l-3 .6.6-3z" />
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

export function IconSliders({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M2.5 5h11M2.5 11h11" />
      <circle cx="6" cy="5" r="1.7" />
      <circle cx="10" cy="11" r="1.7" />
    </Base>
  )
}

export function IconArrowUp({ className }: IconProps) {
  return (
    <Base className={className}>
      <path d="M8 12.5v-9M4.5 7 8 3.5 11.5 7" />
    </Base>
  )
}
