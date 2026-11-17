import { useEffect, useRef, useState } from 'react'
import { getBillingPrice, listBillingPrices } from '../../../../api/billing'
import { listRoutes, saveRoute, type ModelRoute } from '../../../../api/modelRoutes'
import { enableTextProvider, type TextProvider } from '../../../../api/textProviders'
import { errorMessage } from '../../../../api/http'
import { usePriceEditor } from '../../../../components/BillingPriceEditor/logic/usePriceEditor'
import type { PriceRow } from '../../../../types/billing'
import { joinModelRoute, newModelRoute } from './providerSetup'

export function useProviderPricing(provider: TextProvider, onChanged: (provider: TextProvider) => void) {
  const [groups, setGroups] = useState<ModelRoute[]>([]), [prices, setPrices] = useState<PriceRow[]>([])
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [joinTarget, setJoinTarget] = useState<ModelRoute | null>(null)
  const alive = useRef(true), generation = useRef(0), pending = useRef(false)
  const editor = usePriceEditor(row => setPrices(rows => [...rows.filter(r => r.offering.subject !== row.offering.subject), row]))
  useEffect(() => {
    alive.current = true
    const current = ++generation.current
    Promise.all([listRoutes(), listBillingPrices()]).then(([routes, billing]) => { if (alive.current && current === generation.current) { setGroups(routes.groups); setPrices(billing.list) } }).catch(e => { if (alive.current && current === generation.current) setError(errorMessage(e)) }).finally(() => { if (alive.current && current === generation.current) setLoading(false) })
    return () => { alive.current = false }
  }, [provider])
  async function refresh() {
    if (pending.current) return
    const current = ++generation.current
    setLoading(true); setError('')
    try { const [routes, billing] = await Promise.all([listRoutes(), listBillingPrices()]); if (alive.current && current === generation.current) { setGroups(routes.groups); setPrices(billing.list) } }
    catch (e) { if (alive.current && current === generation.current) setError(errorMessage(e)) }
    finally { if (alive.current && current === generation.current) setLoading(false) }
  }
  async function action(work: () => Promise<void>) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(''); setMessage('')
    try { await work() } catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  async function openPrice(subject: string) {
    await action(async () => { const row = await getBillingPrice(subject); if (alive.current) editor.choose(row) })
  }
  function retail(model: string) { return openPrice(`route-text:${model}`) }
  function cost(model: string) { return openPrice(`cost:text:${provider.id}:${model}`) }
  async function prepare(model: string) {
    await action(async () => {
      if (!provider.enabled) throw new Error('请先启用连接，再接入模型')
      const latest = await listRoutes()
      let group = latest.groups.find(g => g.kind === 'text' && g.model === model)
      if (group && !group.members.some(m => m.provider === provider.id)) throw new Error('该型号已有分组，请明确点击“加入为备用渠道”；不会自动替换现有配置')
      if (!group) group = await saveRoute(newModelRoute(model, provider.id))
      if (!alive.current) return
      setGroups(groups => [...groups.filter(g => g.id !== group!.id), group!])
      const row = await getBillingPrice(`route-text:${model}`)
      if (alive.current) editor.choose(row)
    })
  }
  async function join() {
    if (!joinTarget) return
    await action(async () => {
      const result = await saveRoute(joinModelRoute(joinTarget, provider.id))
      if (alive.current) { setGroups(groups => groups.map(g => g.id === result.id ? result : g)); setJoinTarget(null); setMessage('已作为最后优先级的备用渠道加入，原分组名称、售价、其他渠道和启用状态保持。') }
    })
  }
  async function enableConnection() {
    await action(async () => { await enableTextProvider(provider.id, true); if (alive.current) onChanged({ ...provider, enabled: true }) })
  }
  async function enableModel(group: ModelRoute) {
    await action(async () => { const result = await saveRoute({ ...group, enabled: true }); if (alive.current) { setGroups(groups => groups.map(g => g.id === result.id ? result : g)); setMessage('模型已启用；新请求仍需有效本站售价。') } })
  }
  const rows = provider.models.map(model => {
    const group = groups.find(g => g.kind === 'text' && g.model === model)
    return { model, group, connected: !!group?.members.some(member => member.provider === provider.id), price: prices.find(p => p.offering.subject === `route-text:${model}`), cost: prices.find(p => p.offering.subject === `cost:text:${provider.id}:${model}`) }
  })
  return { rows, editor, loading, busy, error: error || (!editor.selected ? editor.error : ''), message, joinTarget, setJoinTarget, refresh, prepare, retail, cost, join, enableConnection, enableModel }
}
