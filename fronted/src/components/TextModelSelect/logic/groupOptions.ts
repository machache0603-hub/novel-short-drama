// 按 group 字段把模型选项分组（optgroup）；没有任何分组时返回单个无标题分组，保持原有平铺显示。
export interface ModelOption { ref: string; name: string; group?: string }
export interface ModelOptionGroup<T extends ModelOption> { label: string; items: T[] }

export function groupOptions<T extends ModelOption>(options: readonly T[]): ModelOptionGroup<T>[] {
  if (!options.some(option => option.group)) return [{ label: '', items: [...options] }]
  const groups: ModelOptionGroup<T>[] = []
  for (const option of options) {
    const label = option.group || '其他'
    let group = groups.find(item => item.label === label)
    if (!group) { group = { label, items: [] }; groups.push(group) }
    group.items.push(option)
  }
  return groups
}
