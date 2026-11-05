import type { ApiImageGeneration } from '../../../api/workflow'

export function imageGenerationControl(state?: ApiImageGeneration) {
  const pending = state?.status === 'running'
  const paused = pending && state.paused === true
  return {
    paused,
    canPause: pending && !paused && state.canPause === true,
    canResume: paused,
    pausedLabel: '已暂停本站重试，原任务已保留；不代表上游已取消',
  }
}

// Both the canvas watcher and open editor use this gate. A GET that started
// before/during a control request must not undo its authoritative response.
export function createImageGenerationRequestGate() {
  const revisions = new Map<string, number>()
  const changing = new Set<string>()
  return {
    read(key: string) { return changing.has(key) ? undefined : revisions.get(key) ?? 0 },
    current(key: string, revision: number) { return !changing.has(key) && (revisions.get(key) ?? 0) === revision },
    begin(key: string) {
      if (changing.has(key)) throw new Error('正在处理这笔图片任务，请稍候')
      const revision = (revisions.get(key) ?? 0) + 1
      revisions.set(key, revision)
      changing.add(key)
      return () => {
        if (revisions.get(key) !== revision) return
        revisions.set(key, revision + 1)
        changing.delete(key)
      }
    },
  }
}
