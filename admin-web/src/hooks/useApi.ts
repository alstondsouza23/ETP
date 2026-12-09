import { useCallback, useEffect, useRef, useState } from 'react'

import { useLive } from '../context/LiveContext'
import { api } from '../lib/api'

/**
 * GET a resource and refetch it when any of the live `topics` change
 * (debounced). `path` null disables the request.
 */
export function useApi<T>(path: string | null, topics: string[] = [], debounceMs = 400) {
  const { subscribe } = useLive()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(Boolean(path))
  const timer = useRef<number | null>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    if (!path) return
    const mySeq = ++seq.current
    try {
      const r = await api<T>(path)
      if (mySeq === seq.current) {
        setData(r)
        setError(null)
      }
    } catch (err) {
      if (mySeq === seq.current) setError((err as Error).message)
    } finally {
      if (mySeq === seq.current) setLoading(false)
    }
  }, [path])

  useEffect(() => {
    setLoading(Boolean(path))
    setData(null)
    void load()
  }, [load, path])

  const topicKey = topics.join(',')
  useEffect(() => {
    if (!path || !topicKey) return
    return subscribe(topicKey.split(','), () => {
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void load(), debounceMs)
    })
  }, [subscribe, topicKey, load, path, debounceMs])

  return { data, error, loading, reload: load, setData }
}
