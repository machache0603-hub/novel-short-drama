import { useMemo } from 'react'
import type { AttachRefMeta } from './refInput'
import { referenceMetaResolver } from './refInput'

const referenceToken = /\{\{(附件|图片|任务|角色|参考图)[:：]\s*([^{}]+?)\s*\}\}/g

// 与输入框引用卡片一致：统计可见名称，不把存储用的资产 ID 算作正文。
export function videoPromptVisibleText(value: string, metas: AttachRefMeta[]) {
  const resolveMeta = referenceMetaResolver(metas)
  return value.replace(referenceToken, (token: string, kind: string, body: string) => {
    if (kind === '附件') return body.trim()
    const meta = resolveMeta(token)
    if (kind === '参考图' && !meta) return token
    return meta?.name ?? (body.split(':').pop() ?? body).trim()
  })
}

export function videoPromptCharacterCount(text: string) {
  const trimmed = text.trim()
  let count = 0
  for (let index = 0; index < trimmed.length; index++, count++) {
    if (trimmed.codePointAt(index)! > 0xffff) index++
  }
  return count
}

export function useVideoPromptCount(value: string, promptMax: number | undefined, loading: boolean, metas: AttachRefMeta[]) {
  const text = videoPromptVisibleText(value, metas)
  const count = useMemo(() => videoPromptCharacterCount(text), [text])
  const limit = Number.isSafeInteger(promptMax) && promptMax! > 0 ? promptMax : undefined
  const exceeded = !loading && limit !== undefined && count > limit
  return {
    exceeded,
    label: loading ? '正在读取字数…' : limit === undefined ? `${count.toLocaleString('zh-CN')} / 上限未提供` : `${count.toLocaleString('zh-CN')} / ${limit.toLocaleString('zh-CN')} 字`,
    warning: exceeded ? `已超出 ${(count - limit!).toLocaleString('zh-CN')} 字` : '',
    hint: '按当前输入计数，首尾空白不计，引用名称计入字数；附件、记忆等附加内容以提交时校验为准。',
  }
}
