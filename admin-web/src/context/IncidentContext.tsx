import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'

import { useApi } from '../hooks/useApi'
import type { Incident } from '../lib/types'

const KEY = 'abhedya.incident'

interface IncidentState {
  incidents: Incident[]
  incident: Incident | null
  setIncidentId: (id: string) => void
  reload: () => Promise<void>
  loading: boolean
}

const IncidentContext = createContext<IncidentState | null>(null)

export function IncidentProvider({ children }: { children: ReactNode }) {
  const { data, reload, loading } = useApi<{ incidents: Incident[] }>('/api/incidents', ['incidents', 'persons'], 800)
  const [selected, setSelected] = useState<string | null>(() => {
    try {
      return localStorage.getItem(KEY)
    } catch {
      return null
    }
  })
  const incidents = useMemo(() => data?.incidents ?? [], [data])

  // Default to the active incident, else the newest one.
  useEffect(() => {
    if (!incidents.length) return
    if (!selected || !incidents.some((i) => i.id === selected)) {
      const pick = incidents.find((i) => i.status === 'ACTIVE') ?? incidents[0]!
      setSelected(pick.id)
    }
  }, [incidents, selected])

  const value = useMemo<IncidentState>(
    () => ({
      incidents,
      incident: incidents.find((i) => i.id === selected) ?? null,
      setIncidentId: (id: string) => {
        setSelected(id)
        try {
          localStorage.setItem(KEY, id)
        } catch {
          /* ignore */
        }
      },
      reload,
      loading,
    }),
    [incidents, selected, reload, loading],
  )
  return <IncidentContext.Provider value={value}>{children}</IncidentContext.Provider>
}

export function useIncident(): IncidentState {
  const ctx = useContext(IncidentContext)
  if (!ctx) throw new Error('useIncident must be used inside IncidentProvider')
  return ctx
}
