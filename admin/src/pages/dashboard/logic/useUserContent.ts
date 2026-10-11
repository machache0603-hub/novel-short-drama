import { useRef, useState } from 'react'
import type { AdminUser } from '../../../api/admin'

export type UserContentController = ReturnType<typeof useUserContent>

export function useUserContent() {
  const [user, setUser] = useState<AdminUser | null>(null)
  const requestID = useRef(0)

  function open(nextUser: AdminUser) {
    requestID.current += 1
    setUser(nextUser)
  }

  function close() {
    requestID.current += 1
    setUser(null)
  }

  return { user, loading: false, error: '', open, close }
}
