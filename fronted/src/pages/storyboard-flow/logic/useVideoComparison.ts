import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react'
import type { FlowEdge, FlowNode, NodeRun } from './types'
import { comparisonVersion, parameterComparison, videoFamilies } from './videoComparison'

export function useVideoComparison(nodes: FlowNode[], edges: FlowEdge[], states: Record<string, NodeRun>, sourceId: string) {
  const families = useMemo(() => videoFamilies(nodes, edges), [nodes, edges])
  const initial = families.find(family => family.nodes.some(node => node.id === sourceId)) ?? families[0]
  const [familyId, setFamilyId] = useState(initial?.id ?? '')
  const family = families.find(item => item.id === familyId) ?? initial
  const [leftId, setLeftId] = useState(sourceId || family?.nodes[0]?.id || '')
  const [rightId, setRightId] = useState(family?.nodes.find(node => node.id !== sourceId)?.id ?? '')
  const leftNode = family?.nodes.find(node => node.id === leftId) ?? family?.nodes[0]
  const rightNode = family?.nodes.find(node => node.id === rightId && node.id !== leftNode?.id) ?? family?.nodes.find(node => node.id !== leftNode?.id)
  const left = leftNode ? comparisonVersion(leftNode, nodes, edges, states) : null
  const right = rightNode ? comparisonVersion(rightNode, nodes, edges, states) : null
  const [playing, setPlaying] = useState(false), [error, setError] = useState(''), [time, setTime] = useState(0), [duration, setDuration] = useState(0)
  const leftVideo = useRef<HTMLVideoElement | null>(null), rightVideo = useRef<HTMLVideoElement | null>(null)
  const playRequest = useRef(0)
  const stop = useCallback(() => { playRequest.current++; leftVideo.current?.pause(); rightVideo.current?.pause(); setPlaying(false) }, [])
  useEffect(() => () => { playRequest.current++; leftVideo.current?.pause(); rightVideo.current?.pause() }, [])
  const setLeftVideo = useCallback((element: HTMLVideoElement | null) => { leftVideo.current = element }, [])
  const setRightVideo = useCallback((element: HTMLVideoElement | null) => { rightVideo.current = element }, [])
  function reset() { stop(); setError(''); setTime(0); setDuration(0) }
  function chooseFamily(id: string) { reset(); setFamilyId(id); const target = families.find(item => item.id === id); setLeftId(target?.nodes[0]?.id ?? ''); setRightId(target?.nodes[1]?.id ?? '') }
  function chooseLeft(id: string) { reset(); setLeftId(id); if (id === rightId) setRightId(leftId) }
  function chooseRight(id: string) { reset(); setRightId(id) }
  function onReady() { const a = leftVideo.current?.duration ?? 0, b = rightVideo.current?.duration ?? 0; if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) setDuration(Math.min(a, b)) }
  function onError() { stop(); setError('视频加载失败，请检查产物文件。') }
  async function togglePlayback() {
    if (playing) { stop(); return }
    const a = leftVideo.current, b = rightVideo.current
    if (!a || !b || !left?.url || !right?.url) return
    setError('')
    if (!a.getAttribute('src')) a.src = left.url
    if (!b.getAttribute('src')) b.src = right.url
    const sequence = ++playRequest.current
    const start = time >= duration - .05 ? 0 : time
    a.currentTime = start; b.currentTime = start
    const results = await Promise.allSettled([a.play(), b.play()])
    if (sequence !== playRequest.current) return
    if (results.some(result => result.status === 'rejected')) { onError(); return }
    setPlaying(true)
  }
  function seek(event: ChangeEvent<HTMLInputElement>) {
    const value = Number(event.target.value)
    if (leftVideo.current) leftVideo.current.currentTime = value
    if (rightVideo.current) rightVideo.current.currentTime = value
    setTime(value)
  }
  function onTime(event: SyntheticEvent<HTMLVideoElement>) {
    const current = event.currentTarget.currentTime
    setTime(current)
    const other = rightVideo.current
    if (playing && other && Math.abs(other.currentTime - current) > .15) other.currentTime = current
    if (playing && duration > 0 && current >= duration) stop()
  }
  return { families: families.map(item => ({ value: item.id, label: `${item.title} · ${item.nodes.length} 个版本` })), familyId: family?.id ?? '',
    choices: family?.nodes.map(node => ({ value: node.id, label: `${node.title}${node.videoPreferred ? ' · 已采用' : ''}` })) ?? [],
    rightChoices: family && family.nodes.length > 1 ? family.nodes.filter(node => node.id !== left?.id).map(node => ({ value: node.id, label: `${node.title}${node.videoPreferred ? ' · 已采用' : ''}` })) : [{ value: '', label: '暂无其他版本', disabled: true }],
    left, right, rows: left && right ? parameterComparison(left, right) : [], chooseFamily, chooseLeft, chooseRight,
    setLeftVideo, setRightVideo, playing, error, time, duration, timeLabel: `${time.toFixed(1)} / ${duration.toFixed(1)} 秒`, togglePlayback, seek, onReady, onError, onTime, stop }
}
