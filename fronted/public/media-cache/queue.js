// Request coalescing with independent consumer cancellation. An offscreen
// consumer cannot cancel a still-visible consumer of the same asset.
export function abortable(promise, signal) {
  return new Promise((resolve,reject)=>{
    const abort = () => reject(signal.reason || new DOMException('Cancelled','AbortError'))
    signal.addEventListener('abort',abort,{once:true})
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
    if(signal.aborted) abort()
  })
}
export class LoadQueue {
  constructor(limit = 4, groupLimits = {}) { this.limit = limit; this.groupLimits = groupLimits; this.groups = new Map(); this.active = 0; this.jobs = new Map(); this.pending = [] }
  run(key, task, signal, group = '') {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled','AbortError'))
    let job = this.jobs.get(key)
    if (!job) {
      job = { key, task, group, controller: new AbortController(), consumers: new Set() }
      this.jobs.set(key, job); this.pending.push(job)
    }
    const result = new Promise((resolve, reject) => {
      const consumer = { resolve, reject, signal }
      consumer.abort = () => {
        job.consumers.delete(consumer); reject(new DOMException('Cancelled','AbortError'))
        if (!job.consumers.size) { job.controller.abort(); if (this.jobs.get(key) === job) this.jobs.delete(key) }
      }
      signal?.addEventListener('abort', consumer.abort, { once: true }); job.consumers.add(consumer)
    })
    this.pump(); return result
  }
  pump() {
    while (this.active < this.limit && this.pending.length) {
      const index = this.pending.findIndex(job => !job.consumers.size || (this.groups.get(job.group) || 0) < (this.groupLimits[job.group] ?? this.limit))
      if (index < 0) break
      const [job] = this.pending.splice(index, 1)
      if (!job.consumers.size) continue
      this.active++
      this.groups.set(job.group, (this.groups.get(job.group) || 0) + 1)
      Promise.resolve().then(() => job.task(job.controller.signal)).then(
        value => { for (const c of job.consumers) c.resolve(value) },
        error => { for (const c of job.consumers) c.reject(error) },
      ).finally(() => {
        for (const c of job.consumers) c.signal?.removeEventListener('abort', c.abort)
        if (this.jobs.get(job.key) === job) this.jobs.delete(job.key)
        this.active--; this.groups.set(job.group, this.groups.get(job.group) - 1); this.pump()
      })
    }
  }
}
