import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'

import { api, getToken, setToken, setUnauthorizedHandler } from '../lib/api'
import type { Staff } from '../lib/types'

interface AuthState {
  staff: Staff | null
  token: string | null
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTok] = useState<string | null>(() => getToken())
  const [staff, setStaff] = useState<Staff | null>(null)
  const [loading, setLoading] = useState<boolean>(Boolean(getToken()))

  const logout = useCallback(() => {
    setToken(null)
    setTok(null)
    setStaff(null)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(logout)
    return () => setUnauthorizedHandler(null)
  }, [logout])

  useEffect(() => {
    if (!token) {
      setLoading(false)
      return
    }
    let cancelled = false
    api<{ staff: Staff }>('/api/staff/me')
      .then((r) => !cancelled && setStaff(r.staff))
      .catch(() => !cancelled && logout())
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [token, logout])

  const login = useCallback(async (username: string, password: string) => {
    const r = await api<{ token: string; staff: Staff }>('/api/staff/login', { body: { username, password } })
    setToken(r.token)
    setTok(r.token)
    setStaff(r.staff)
  }, [])

  const value = useMemo(() => ({ staff, token, loading, login, logout }), [staff, token, loading, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
