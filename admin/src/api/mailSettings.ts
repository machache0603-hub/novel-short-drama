import { request } from './http'
export interface MailSettings {
  enabled: boolean
  host: string
  port: string
  user: string
  fromName: string
  hasPassword: boolean
}
export type MailForm = Omit<MailSettings, 'hasPassword'> & { password: string }
export const fetchMailSettings = () => request<MailSettings>('/api/admin/mail-settings')
export const saveMailSettings = (form: MailForm) => request<MailSettings>('/api/admin/mail-settings', { method: 'PUT', body: JSON.stringify(form) })
