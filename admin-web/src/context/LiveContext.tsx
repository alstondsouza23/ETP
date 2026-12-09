import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'

import { API_URL } from '../lib/api'
import type { Alert, PersonState } from '../lib/types'
import { useAuth } from './AuthContext'

/**
 * One Socket.IO connection for the console. The server pushes:
 *   person_event   every state change (from the DB trigger, whoever wrote it)
 *   entity_change  {table, op, id} for SOS, assignments, shelters, alerts, risk...
 *   alert_created  new alert drafted by the risk workflow
 * Pages subscribe to "topics" and refetch when they change.
 */
export interface LivePersonEvent {
  id: number
  person_id: string
  incident_id: string | null
  from_state: PersonState | null
  to_state: PersonState
  source: string
  actor: string | null
  note: string | null
  created_at: string
}

type Listener = () => void

interface LiveState {
  connected: boolean
  socket: Socket | null
  /** Subscribe to change topics: 'persons' or a table name such as 'sos_reports'. */
  subscribe: (topics: string[], fn: Listener) => () => void
  recentEvents: LivePersonEvent[]
  lastAlert: Alert | null
  dismissAlert: () => void
}

const LiveContext = createContext<LiveState | null>(null)

export function LiveProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth()
  const [socket, setSocket] = useState<Socket | null>(null)
  const [connected, setConnected] = useState(false)
  const [recentEvents, setRecentEvents] = useState<LivePersonEvent[]>([])
  const [lastAlert, setLastAlert] = useState<Alert | null>(null)
  const listeners = useRef(new Map<string, Set<Listener>>())

  useEffect(() => {
    if (!token) return
    const s = io(API_URL, { auth: { token }, transports: ['websocket', 'polling'] })
    const notify = (topic: string) => {
      listeners.current.get(topic)?.forEach((fn) => fn())
      listeners.current.get('*')?.forEach((fn) => fn())
    }
    s.on('connect', () => setConnected(true))
    s.on('disconnect', () => setConnected(false))
    s.on('connect_error', () => setConnected(false))
    s.on('person_event', (e: LivePersonEvent) => {
      setRecentEvents((prev) => [e, ...prev].slice(0, 200))
      notify('persons')
    })
    s.on('entity_change', (e: { table: string }) => {
      notify(e.table)
    })
    s.on('alert_created', (a: Alert) => {
      if (a.status === 'PENDING_APPROVAL') setLastAlert(a)
      notify('alerts')
    })
    setSocket(s)
    return () => {
      s.close()
      setSocket(null)
      setConnected(false)
    }
  }, [token])

  const value = useMemo<LiveState>(
    () => ({
      connected,
      socket,
      recentEvents,
      lastAlert,
      dismissAlert: () => setLastAlert(null),
      subscribe: (topics, fn) => {
        for (const t of topics) {
          if (!listeners.current.has(t)) listeners.current.set(t, new Set())
          listeners.current.get(t)!.add(fn)
        }
        return () => {
          for (const t of topics) listeners.current.get(t)?.delete(fn)
        }
      },
    }),
    [connected, socket, recentEvents, lastAlert],
  )
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>
}

export function useLive(): LiveState {
  const ctx = useContext(LiveContext)
  if (!ctx) throw new Error('useLive must be used inside LiveProvider')
  return ctx
}
