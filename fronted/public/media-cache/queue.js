// Request coalescing with independent consumer cancellation. An offscreen
// consumer cannot cancel a still-visible consumer of the same asset.
export class LoadQueue {
  constructor(limit = 4) { this.limit = limit; this.active = 0; this.jobs = new Map(); this.pending = [] }
  run(key, task, signal) {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled','AbortError'))
    let job = this.jobs.get(key)
    if (!job) {
      job = { key, task, controller: new AbortController(), consumers: new Set() }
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
      const job = this.pending.shift()
      if (!job.consumers.size) continue
      this.active++
      Promise.resolve().then(() => job.task(job.controller.signal)).then(
        value => { for (const c of job.consumers) c.resolve(value) },
        error => { for (const c of job.consumers) c.reject(error) },
      ).finally(() => {
        for (const c of job.consumers) c.signal?.removeEventListener('abort', c.abort)
        if (this.jobs.get(job.key) === job) this.jobs.delete(job.key)
        this.active--; this.pump()
      })
    }
  }
}
