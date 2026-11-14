import type { DiscoveredImageModel, ImageProvider, ProviderForm } from '../../../../api/imageProviders'

export function imageProviderSaveIssue(form: ProviderForm, configured: ImageProvider | undefined, discovered: DiscoveredImageModel[] | null): string {
  const retainsConnection = configured
    && form.protocol === (configured.protocol || 'image-tasks')
    && form.base.trim() === configured.base.trim()
    && !form.key.trim()
  const retainsModels = configured && form.models.every(model => configured.models.includes(model))
  if (discovered === null && !(retainsConnection && retainsModels)) {
    return configured
      ? '接入协议、API 地址、密钥或型号已更改，请先获取模型与计费，再确认需要开放的型号。'
      : '请先获取模型与计费，再手动勾选需要开放的型号。'
  }
  return form.models.length ? '' : '请至少选择一个需要开放的型号。'
}
