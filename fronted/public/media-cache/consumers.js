// Browser image removal/fetch abort does not reliably abort the worker's
// FetchEvent.request.signal. Relay explicit consumer cancellation per client.
export class PreviewConsumers {
  constructor() { this.active = new Map();this.cancelled = new Map() }
  key(client, token) { return client && /^[0-9a-f-]{36}$/i.test(token || '') ? `${client}:${token}` : '' }
  prune() {
    const cutoff = Date.now() - 60000
    for(const [key,at] of this.cancelled) if(at<cutoff) this.cancelled.delete(key)
    while(this.cancelled.size>1024) this.cancelled.delete(this.cancelled.keys().next().value)
  }
  begin(client, token, signal) {
    const key = this.key(client,token)
    if(!key) return {signal,release:()=>{}}
    this.prune()
    const controller = new AbortController()
    const previous = this.active.get(key)
    previous?.abort()
    this.active.set(key,controller)
    if(this.cancelled.has(key)) controller.abort()
    return {signal:AbortSignal.any([signal,controller.signal]),release:()=>{if(this.active.get(key)===controller)this.active.delete(key)}}
  }
  cancel(client, token) {
    const key = this.key(client,token)
    if(!key) return
    this.active.get(key)?.abort();this.cancelled.set(key,Date.now());this.prune()
  }
}
