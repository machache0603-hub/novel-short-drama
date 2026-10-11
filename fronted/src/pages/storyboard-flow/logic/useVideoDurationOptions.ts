import type { VideoParameterOption } from './useVideoParameterSelect'
export function useVideoDurationOptions(options: VideoParameterOption[], value: number) {
  const values = options.filter(item => item.value && !item.disabled).map(item => Number(item.value)).filter(Number.isFinite)
  const min = values.length ? Math.min(...values) : 1
  const max = values.length ? Math.max(...values) : 15
  return { min, max, rangeValue: value || min, label: value ? `${value}s` : '默认', invalid: !!value && (!Number.isInteger(value) || value < min || value > max) }
}
