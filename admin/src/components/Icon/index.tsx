import { iconPaths, type IconKey } from './logic/paths'

interface Props {
  name: IconKey
  size?: number
  className?: string
}

// 装饰图标：始终 aria-hidden，按钮与链接的无障碍名称由可见文字或 aria-label 提供。
export default function Icon({ name, size = 16, className }: Props) {
  return (
    <svg aria-hidden="true" focusable="false" className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={iconPaths[name]} />
    </svg>
  )
}
