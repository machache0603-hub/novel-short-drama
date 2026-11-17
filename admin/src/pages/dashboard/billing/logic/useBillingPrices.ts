import { useEffect, useRef, useState } from 'react'
import { listBillingPrices } from '../../../../api/billing'
import { errorMessage } from '../../../../api/http'
import type { PriceRow } from '../../../../types/billing'
import { usePriceEditor } from '../../../../components/BillingPriceEditor/logic/usePriceEditor'

export function useBillingPrices(query: string) {
  const params = new URLSearchParams(query)
  const [tab, setTab] = useState(params.get('tab') === 'settlements' ? 'settlements' : 'prices')
  const [list, setList] = useState<PriceRow[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [kind, setKind] = useState(params.get('kind') ?? ''), [scope, setScope] = useState(params.get('scope') ?? 'retail'), [search, setSearch] = useState(params.get('provider') ?? params.get('model') ?? '')
  const editor = usePriceEditor(row => setList(rows => rows.map(r => r.offering.subject === row.offering.subject ? row : r)))
  const { choose } = editor
  const alive = useRef(true), sequence = useRef(0)
  useEffect(() => {
    alive.current = true
    const controller = new AbortController(), current = ++sequence.current
    listBillingPrices(controller.signal).then(result => {
      if (!alive.current || current !== sequence.current) return
      setList(result.list)
      const subject = new URLSearchParams(query).get('subject'), row = result.list.find(r => r.offering.subject === subject)
      if (row) choose(row)
    }).catch(e => { if (alive.current && !controller.signal.aborted) setError(errorMessage(e, '读取价格方案失败')) }).finally(() => { if (alive.current) setLoading(false) })
    return () => { alive.current = false; controller.abort() }
  }, [query, choose])
  async function refresh() {
    if (editor.busy) return
    const current = ++sequence.current
    setLoading(true); setError('')
    try { const result = await listBillingPrices(); if (alive.current && current === sequence.current) setList(result.list) }
    catch (e) { if (alive.current && current === sequence.current) setError(errorMessage(e)) }
    finally { if (alive.current && current === sequence.current) setLoading(false) }
  }
  const needle = search.trim().toLowerCase()
  const rows = list.filter(row => (!kind || row.offering.kind === kind) && (!scope || row.offering.scope === scope) && (!needle || [row.offering.subject, row.offering.model, row.offering.title, ...(row.offering.candidates ?? []).flatMap(c => [c.id, c.model])].some(value => value.toLowerCase().includes(needle))))
  return { ...editor, error: editor.error || error, tab, setTab, rows, loading, kind, setKind, scope, setScope, search, setSearch, refresh }
}
