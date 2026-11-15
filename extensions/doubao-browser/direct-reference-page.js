// 在网页主世界内调用原生上传授权和附件接口；原图字节不进入浏览器。
export async function directReferencePage(command, payload) {
  try {
    if (location.href !== payload.canvasURL || !/^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(location.href)) throw new Error('page_changed')
    const pageRuntime = globalThis.__mojianPageRuntimeV1.get()
    const { require, accountOf } = pageRuntime
    // Bundle module IDs change between Doubao releases. Resolve the resource
    // service by its two required capabilities, never by a minified ID.
    function resourceAPI() {
      const valid = value => value && typeof value.ResourceRegister === 'function' && typeof value.GetFileURL === 'function'
      const cache = globalThis.__mojianResourceAPIV1 ||= new WeakMap()
      const saved = cache.get(require)
      if (saved && require.m?.[saved.id] === saved.factory && valid(saved.api)) return saved.api
      const modules = Object.entries(require.m || {})
      if (modules.length > 20000) throw new Error('direct_reference_adapter')
      const candidates = modules.filter(([, factory]) => {
        const source = Function.prototype.toString.call(factory)
        return source.includes('ResourceRegister') && source.includes('GetFileURL')
      })
      if (!candidates.length || candidates.length > 16) throw new Error('direct_reference_adapter')
      const matches = new Map()
      for (const [id, factory] of candidates) {
        const exports = require(id), values = [exports, ...Object.values(exports || {})]
        if (values.length > 200) throw new Error('direct_reference_adapter')
        for (const api of values) if (valid(api)) matches.set(api, { id, factory, api })
      }
      if (matches.size !== 1) throw new Error('direct_reference_adapter')
      const resolved = [...matches.values()][0]
      cache.set(require, resolved)
      return resolved.api
    }
    const api = resourceAPI()
    const owner = accountOf()
    if (!owner || typeof api?.ResourceRegister !== 'function') throw new Error('direct_reference_adapter')
    const state = globalThis.__mojianDirectReferences ||= { records: new Map() }
    const key = `${payload.job.id}:${payload.nodeId}:${payload.index}`
    if (command === 'release') { state.records.delete(key); return { ok: true } }
    const nativeScope = payload.nativeDraft ? await globalThis.__mojianNativeVideoV1.node(payload) : null
    if (nativeScope && !['prepare', 'commit', 'register'].includes(command)) throw new Error('uncertain')
    for (const [k, item] of state.records) if (item.expiresAt && item.expiresAt < Date.now()) state.records.delete(k)
    const extension = payload.meta.mime === 'image/jpeg' ? 'jpg' : payload.meta.mime === 'image/webp' ? 'webp' : 'png'
    const reference = payload.job.references?.[payload.index]
    if (reference?.sha256 && reference.sha256 !== payload.meta.sha256) throw new Error('uncertain')
    const originalName = typeof reference?.name === 'string' ? reference.name.trim() : ''
    // 新快照使用用户任务名；旧协议缺少名称时仍兼容技术名。名称不参与图片身份核验。
    const suffix = `.${extension}`
    const stem = originalName.replace(/[\x00-\x1f\x7f/\\]/g, '_').replace(/\.(?:png|jpe?g|webp)$/i, '').slice(0, 255 - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
    const name = stem ? stem + suffix : `mojian-${payload.job.id}-${payload.index + 1}${suffix}`
    const encoder = new TextEncoder()
    const hex = data => [...new Uint8Array(data)].map(b => b.toString(16).padStart(2, '0')).join('')
    const sha = async text => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
    const hmac = async (key, text) => {
      const material = typeof key === 'string' ? encoder.encode(key) : key
      const imported = await crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      return crypto.subtle.sign('HMAC', imported, encoder.encode(text))
    }
    const encode = text => encodeURIComponent(text).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    // 网页按地区和运营商轮换线路；固定 SDK 主机和专用线路规则均限定域名。
    // 与服务端 doubao_web.Validate 保持一致，不开放任意域名代理。
    const uploadURL = (host, uri) => {
      const legacyHosts = ['tos-nc2-slb1.bytecdn.cn', 'tos-nc2-slb2.bytecdn.cn', 'tos-lf-x-tob.bytecdn.cn', 'tos-lq-x-tob.bytecdn.cn', 'tos-hl-x-tob.bytecdn.cn']
      const route = /^tos-(?:d-(?:x|cm|ct|cu)-(?:lf|hl|lq)|(?:lf|hl|lq)-x)\.(?:snssdk\.com|bytedancevod\.com)$/
      if (typeof host !== 'string' || (!legacyHosts.includes(host) && !route.test(host)) || typeof uri !== 'string' || uri.length < 8 || !uri.includes('/') || uri.length + 11 > 512) return ''
      if (uri.split('/').some(part => !/^[A-Za-z0-9_.-]+$/.test(part) || part === '.' || part === '..')) return ''
      return `https://${host}/upload/v1/${uri}`
    }
    async function request(action, body, uploader) {
      if (uploader.tokenExpired) await uploader.refreshToken()
      const token = uploader.stsToken
      if (!token.AccessKeyId || !token.SecretAccessKey || !token.SessionToken) throw new Error('direct_reference_auth')
      const params = { Action: action, Version: '2018-08-01', ServiceId: uploader.authToken.service_id }
      if (action === 'ApplyImageUpload') Object.assign(params, { NeedFallback: 'true', FileSize: String(payload.meta.size), FileExtension: `.${extension}` })
      const query = Object.keys(params).sort().map(k => `${encode(k)}=${encode(params[k])}`).join('&')
      const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
      const text = body ? JSON.stringify(body) : ''
      const hash = await sha(text)
      const headers = { 'x-amz-date': date, 'x-amz-security-token': token.SessionToken }
      if (body) headers['x-amz-content-sha256'] = hash
      const names = Object.keys(headers).sort()
      const canonical = [body ? 'POST' : 'GET', '/top/v1', query, names.map(k => `${k}:${headers[k]}\n`).join(''), names.join(';'), hash].join('\n')
      const region = uploader.client.config.region
      if (typeof region !== 'string' || !region) throw new Error('direct_reference_adapter')
      const scope = `${date.slice(0, 8)}/${region}/imagex/aws4_request`
      let signing = await hmac(`AWS4${token.SecretAccessKey}`, date.slice(0, 8))
      for (const part of [region, 'imagex', 'aws4_request']) signing = await hmac(signing, part)
      const signature = hex(await hmac(signing, ['AWS4-HMAC-SHA256', date, scope, await sha(canonical)].join('\n')))
      headers.Authorization = `AWS4-HMAC-SHA256 Credential=${token.AccessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`
      if (body) headers['Content-Type'] = 'application/json'
      const response = await fetch(`/top/v1?${query}`, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: text } : {}), credentials: 'same-origin', signal: AbortSignal.timeout(20000) })
      const result = await response.json()
      if (!response.ok || result.ResponseMetadata?.Error || !result.Result) throw new Error('direct_reference_auth')
      return result.Result
    }
    function context() {
      if (location.href !== payload.canvasURL || accountOf() !== owner) throw new Error('page_changed')
      if (nativeScope) return nativeScope.read()
      const surfaces = [...document.querySelectorAll('[role="application"][aria-label="无限画布"]')].filter(e => e.getClientRects().length)
      if (surfaces.length !== 1) throw new Error('direct_reference_adapter')
      const nodes = [...surfaces[0].querySelectorAll('.react-flow__node[data-id]')].filter(e => e.dataset.id === payload.nodeId)
      const composers = [...surfaces[0].querySelectorAll('[data-canvas-generation-composer="video"]')].filter(e => e.dataset.canvasGenerationItemId === payload.nodeId && e.getClientRects().length)
      if (nodes.length !== 1 || composers.length !== 1) throw new Error('direct_reference_adapter')
      const resource = nodes[0].querySelector('[data-canvas-open-resource-id]')
      if (resource?.dataset.canvasGenerationState !== 'pending' || nodes[0].querySelector('video[src], [data-canvas-loading-transition="loading"]')) throw new Error('uncertain')
      const c = composers[0]
      let el = c.querySelector('[contenteditable="true"],textarea'), fiber
      while (el && c.contains(el)) {
        const property = Object.keys(el).find(k => k.startsWith('__reactFiber$'))
        if (property) { fiber = el[property]; break }
        el = el.parentElement
      }
      const contexts = new Set()
      for (let depth = 0; fiber && depth < 25; depth++, fiber = fiber.return) {
        for (let dep = fiber.dependencies?.firstContext; dep; dep = dep.next) {
          const value = dep.memoizedValue
          if (value?.getAttachmentParams && value?.actions?.addAttachmentDirectly && value.attachmentsStore) contexts.add(value)
        }
      }
      if (contexts.size !== 1) throw new Error('direct_reference_adapter')
      const runtime = [...contexts][0], params = runtime.getAttachmentParams()
      if (!params.chatId?.startsWith('input-engine-')) throw new Error('direct_reference_adapter')
      return { c, runtime, params, attachments: runtime.actions.getAttachments(params) }
    }
    // 切换节点后编辑器可能延迟挂载；只等待原节点，不激活窗口或创建替代节点。
    const deadline = Date.now() + 6000
    for (;;) {
      try { context(); break } catch (error) {
        if (error.message !== 'direct_reference_adapter' || Date.now() >= deadline) throw error
        await new Promise(resolve => setTimeout(resolve, 150))
      }
    }
    let record = state.records.get(key)
    if (record && (record.owner !== owner || record.sha256 !== payload.meta.sha256)) throw new Error('uncertain')
    if (command === 'prepare') {
      if (!record) {
        const service = await pageRuntime.resolve('service')('attachmentUploadStoreService')
        if (typeof service?.getUploader !== 'function') throw new Error('direct_reference_adapter')
        const uploader = await service.getUploader('image')
        if (accountOf() !== owner || location.href !== payload.canvasURL) throw new Error('page_changed')
        const ownerHash = await sha(String(owner))
        const saved = payload.savedTicket
        if (saved) {
          let savedURL
          try { savedURL = new URL(saved.url) } catch { throw new Error('uncertain') }
          const expectedURL = uploadURL(savedURL.host, saved.uri)
          if (saved.ownerHash !== ownerHash || saved.sha256 !== payload.meta.sha256 || !saved.id || !saved.sessionKey || !expectedURL || saved.url !== expectedURL) throw new Error('uncertain')
          record = { ...saved, owner, uploader }
        } else {
          const result = await request('ApplyImageUpload', null, uploader)
          const address = result.UploadAddress, info = address?.StoreInfos?.[0], host = address?.UploadHosts?.[0]
          const url = uploadURL(host, info?.StoreUri)
          if (address?.StoreInfos?.length !== 1 || !url || !info.Auth || !address.SessionKey) throw new Error('direct_reference_adapter')
          record = { owner, ownerHash, sha256: payload.meta.sha256, id: crypto.randomUUID(), uri: info.StoreUri, authorization: info.Auth, url, sessionKey: address.SessionKey, uploader }
        }
        record.expiresAt = Date.now() + 2 * 60 * 60 * 1000
        state.records.set(key, record)
        setTimeout(() => { if (state.records.get(key) === record) state.records.delete(key) }, 2 * 60 * 60 * 1000)
      }
      return { ok: true, ticket: { id: record.id, url: record.url, authorization: record.authorization, sha256: record.sha256, uri: record.uri, sessionKey: record.sessionKey, ownerHash: record.ownerHash } }
    }
    if (!record || record.id !== payload.ticketId) throw new Error('direct_reference_adapter')
    if (command === 'commit') {
      if (!record.result) {
        const result = await request('CommitImageUpload', { SessionKey: record.sessionKey }, record.uploader)
        const item = result.Results?.find(r => r.Uri === record.uri || r.ImageUri === record.uri)
        if (Number(item?.UriStatus) !== 2000) throw new Error('direct_reference_upload')
        record.result = item
        delete record.authorization
      }
      return { ok: true }
    }
    if (command === 'register') {
      if (payload.job.referenceMode !== 'canvas-v1' || !record.result) throw new Error('direct_reference_upload')
      context()
      if (!record.resourceId) {
        const result = await api.ResourceRegister({ tenant_id: '5', scene_id: '148', resource_list: [{ uri: record.uri, resource_type: pageRuntime.resolve('resourceType').Image, meta: { image_meta: { data: { md5: payload.meta.md5, identifier: record.id }, parse_extra: {}, image_info: { width: payload.meta.width, height: payload.meta.height, format: payload.meta.mime.slice(6), size: payload.meta.size, md5: payload.meta.md5, file_name: name } } } }] })
        if (Number(result.code) !== 0 || !result.data?.[record.uri]?.resource_id) throw new Error('direct_reference_upload')
        record.resourceId = result.data[record.uri].resource_id
      }
      context()
      return { ok: true, resource: { uri: record.uri, resourceId: record.resourceId, ownerHash: record.ownerHash, sha256: payload.meta.sha256 } }
    }
    if (command === 'bind') {
      if (!record.result) throw new Error('direct_reference_upload')
      const { runtime, params, attachments } = context()
      const store = pageRuntime.resolve('store')('attachmentUploadStore')
      const matchesURI = attachment => attachment.fileKey === record.uri || store.getState().preprocessTaskMap[attachment.localKey]?.key === record.uri
      const existing = attachments.filter(matchesURI)
      if (existing.length > 1 || attachments.length !== payload.index + existing.length) throw new Error('uncertain')
      let attachment = existing[0]
      if (attachment && store.getState().preprocessTaskMap[attachment.localKey]?.key !== record.uri) throw new Error('uncertain')
      if (!attachment) {
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(payload.meta.preview) || payload.meta.preview.length > 150000) throw new Error('direct_reference_adapter')
        runtime.actions.addAttachmentDirectly({ ...params, type: 'image', fileName: name, fileKey: record.uri, size: payload.meta.size, blobUrl: payload.meta.preview, from: 'canvas_video_generation' })
        const inserted = runtime.actions.getAttachments(params).filter(matchesURI)
        if (inserted.length !== 1) throw new Error('direct_reference_adapter')
        attachment = inserted[0]
      }
      const localKey = attachment.localKey
      const update = fields => store.setState(s => ({ ...s, preprocessTaskMap: { ...s.preprocessTaskMap, [localKey]: { ...s.preprocessTaskMap[localKey], ...fields } } }))
      update({ loading: true, md5: payload.meta.md5, uploadResult: { ImageUri: record.uri, ImageWidth: payload.meta.width, ImageHeight: payload.meta.height } })
      const result = await api.ResourceRegister({ tenant_id: '5', scene_id: '148', resource_list: [{ uri: record.uri, resource_type: pageRuntime.resolve('resourceType').Image, meta: { image_meta: { data: { md5: payload.meta.md5, identifier: localKey }, parse_extra: {}, image_info: { width: payload.meta.width, height: payload.meta.height, format: payload.meta.mime.slice(6), size: payload.meta.size, md5: payload.meta.md5, file_name: name } } } }] })
      if (Number(result.code) !== 0 || !result.data?.[record.uri]?.resource_id) throw new Error('direct_reference_upload')
      if (owner !== accountOf() || location.href !== payload.canvasURL) throw new Error('uncertain')
      context()
      update({ loading: false, failed: false, percent: 100 })
      const nativeStates = pageRuntime.resolve('attachmentStates')(runtime.actions.getAttachments(params), store.getState())
      const ready = nativeStates.find(item => item.localKey === localKey)
      if (!ready || ready.fileKey !== record.uri || ready.status !== 'Normal' || ready.uploadPercent !== 100 || ready.size !== payload.meta.size) throw new Error('direct_reference_adapter')
      record.bound = true
      return { ok: true }
    }
    throw new Error('direct_reference_adapter')
  } catch (error) {
    return { ok: false, code: ['login', 'verification', 'controls_not_ready', 'node_component_unavailable', 'node_creation_unconfirmed', 'page_changed', 'uncertain', 'direct_reference_adapter', 'direct_reference_auth', 'direct_reference_upload'].includes(error.message) ? error.message : 'direct_reference_adapter' }
  }
}
