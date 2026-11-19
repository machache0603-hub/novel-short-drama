import type { MatchCandidate } from './referenceMatch'
import { candidateKind, referenceCandidateScore, referenceStem, type ScriptReference } from './referenceMatchScope'

type ReferenceQuery = Omit<ScriptReference, 'kind'> & { kind?: ScriptReference['kind'] }
const separators = /[\s·・_—–\-()[\]（）【】]+/u
const compact = (name: string) => name.split(separators).join('')

// 名称相似只是候选依据，不表示图片内容一致。限制名称长度及编辑距离，避免长正文比较。
function distance(left: string, right: string, limit: number) {
  const a = [...left], b = [...right]
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]))
    if (Math.min(...row) > limit) return limit + 1
    previous = row
  }
  return previous[b.length]
}

function similarity(wanted: string, alias: string) {
  const a = compact(wanted), b = compact(alias)
  const shorter = a.length < b.length ? a : b, longer = a.length < b.length ? b : a
  if (shorter.length < 2 || longer.length > 100 || /^\d+$/u.test(shorter)) return null
  const aNumbers = a.match(/\d+/gu), bNumbers = b.match(/\d+/gu)
  if (aNumbers && bNumbers && aNumbers.join('|') !== bNumbers.join('|')) return null
  if (a === b) return { score: 95, reason: '空格或分隔符不同' }
  const words = (name: string) => name.split(separators).filter(Boolean).sort().join('|')
  if (words(wanted) === words(alias)) return { score: 90, reason: '名称词序不同' }
  if (longer.includes(shorter) && shorter.length / longer.length >= (shorter.length === 2 ? .5 : .4)) return { score: 80, reason: '名称部分相同，请核对造型或场景版本' }
  // 两字人名不能因只相同一个字而互相推荐；数字编号不同也不猜测。
  if (shorter.length < 3 || /\d/u.test(a + b)) return null
  const limit = Math.min(2, Math.floor(longer.length / 3))
  const difference = distance(a, b, limit)
  return difference <= limit ? { score: 70 - difference, reason: '名称存在少量文字差异' } : null
}

export function referenceSuggestions(reference: ReferenceQuery, candidates: MatchCandidate[]) {
  const wanted = referenceStem(reference.name)
  const ranked = candidates.flatMap(candidate => {
    const exact = referenceCandidateScore(reference, candidate)
    if (exact === 3) return [{ candidate, score: 100, reason: candidate.look ? `形象：${candidate.look}` : '名称一致' }]
    if (reference.keys.length) return [] // 已有稳定引用失效时不猜另一张图片。
    const kind = candidateKind(candidate)
    if (kind && reference.kind && kind !== reference.kind) return []
    const matches = [candidate.title, candidate.fileName, candidate.name, candidate.subject ?? ''].filter(Boolean).map(referenceStem).map(alias => similarity(wanted, alias)).filter(item => item !== null)
    if (exact === 1) matches.push({ score: 80, reason: '请核对场景版本' })
    const best = matches.sort((a, b) => b.score - a.score)[0]
    return best ? [{ candidate, ...best }] : []
  }).sort((a, b) => b.score - a.score)
  const exact = ranked.some(item => item.score === 100)
  const choices = exact ? ranked.filter(item => item.score === 100) : ranked.slice(0, 6)
  return { exact, candidates: choices.map(item => ({ ...item.candidate, matchReason: item.reason })) }
}
