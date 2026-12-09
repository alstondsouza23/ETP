import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'

import { api } from '../lib/api'
import { VULN_LABEL } from '../lib/format'
import type { SearchPerson } from '../lib/types'
import { Badge, Input, StateBadge } from './ui'

/** Registry search by name, phone, household code, ID last 4 or QR person id. */
export function PersonSearch({ onPick, actionLabel = 'Select', placeholder }: { onPick: (p: SearchPerson) => void; actionLabel?: string; placeholder?: string }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchPerson[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([])
      return
    }
    const ctrl = new AbortController()
    const t = window.setTimeout(async () => {
      setLoading(true)
      try {
        const r = await api<{ people: SearchPerson[] }>(`/api/persons?q=${encodeURIComponent(q.trim())}`, { signal: ctrl.signal })
        setResults(r.people)
      } catch {
        /* aborted or failed */
      } finally {
        setLoading(false)
      }
    }, 250)
    return () => {
      ctrl.abort()
      window.clearTimeout(t)
    }
  }, [q])

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-400" />
        <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder ?? 'Name, phone, household code or last 4 of ID'} />
      </div>
      {loading && <div className="mt-2 text-xs text-slate-400">Searching…</div>}
      <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100 empty:hidden">
        {results.map((p) => (
          <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {p.fullName}
                {p.age != null && <span className="font-normal text-slate-500">, {p.age}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                {p.householdCode}
                {p.idLast4 && <span>· ID ••{p.idLast4}</span>}
                {p.shelterName && <span>· {p.shelterName}</span>}
                {p.vulnerabilities.map((v) => (
                  <Badge key={v} className="bg-rose-50 text-rose-700 ring-rose-200">
                    {VULN_LABEL[v] ?? v}
                  </Badge>
                ))}
              </div>
            </div>
            <StateBadge state={p.state} />
            <button onClick={() => onPick(p)} className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700">
              {actionLabel}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
