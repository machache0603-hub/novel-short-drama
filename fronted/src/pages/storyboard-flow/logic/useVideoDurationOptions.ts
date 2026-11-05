import type { VideoParameterOption } from './useVideoParameterSelect'
export function useVideoDurationOptions(options: VideoParameterOption[], value: number) {
  const values = options.filter(item => item.value && !item.disabled).map(item => Number(item.value)).filter(Number.isFinite)
  const min = values.length ? Math.min(...values) : 1
  const max = values.length ? Math.max(...values) : 15
  const indexed = values.some((duration, index) => index > 0 && duration !== values[index - 1] + 1)
  return { min, max, sliderMin: indexed ? 0 : min, sliderMax: indexed ? values.length - 1 : max,
    rangeValue: indexed ? Math.max(0, values.indexOf(value)) : values.includes(value) ? value : min,
    fromSlider: (position: string) => indexed ? values[Number(position)] ?? min : values.includes(Number(position)) ? Number(position) : min,
    label: value ? `${value}s` : '默认', invalid: !!value && !values.includes(value) }
}
