import { STATE_META, STATE_ORDER } from '../lib/format'
import type { Headcount, PersonState } from '../lib/types'
import { Stat } from './ui'

const KEY: Record<PersonState, keyof Headcount> = {
  REGISTERED: 'registered',
  AT_RISK: 'at_risk',
  CHECKED_IN_SAFE: 'checked_in_safe',
  UNKNOWN: 'unknown',
  SOS: 'sos',
  LOCATED: 'located',
  RESCUE_ASSIGNED: 'rescue_assigned',
  RESCUED: 'rescued',
  IN_SHELTER: 'in_shelter',
  CONFIRMED_SAFE: 'confirmed_safe',
}

export function HeadcountStats({ h }: { h: Headcount }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className="col-span-2 rounded-xl border border-red-200 bg-gradient-to-br from-red-50 to-white p-4 shadow-sm lg:col-span-1">
        <div className="text-xs font-semibold tracking-wide text-red-700 uppercase">Unaccounted</div>
        <div className="mt-1 text-5xl font-extrabold text-red-600 tabular-nums" data-testid="unaccounted">
          {h.unaccounted}
        </div>
        <div className="mt-1 text-xs text-red-700/80">
          of {h.total} people · {h.unaccounted_vulnerable} vulnerable
        </div>
      </div>
      <Stat label="Need help (SOS)" value={h.sos + h.located} tone={h.sos ? 'danger' : 'default'} sub={`${h.unknown} silent · ${h.at_risk} at risk`} />
      <Stat label="Rescue in progress" value={h.rescue_assigned + h.rescued} sub={`${h.rescue_assigned} team assigned · ${h.rescued} rescued`} />
      <Stat label="Safe" value={h.in_shelter + h.confirmed_safe + h.checked_in_safe} tone="success" sub={`${h.in_shelter} shelter · ${h.confirmed_safe} verified · ${h.checked_in_safe} self-reported`} />
      <Stat label="Onboarded" value={`${h.onboarded}/${h.total}`} sub={`${h.not_onboarded} need door-to-door follow-up`} />
    </div>
  )
}

export function StateBar({ h }: { h: Headcount }) {
  const total = Math.max(1, h.total)
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded-full bg-slate-100">
        {STATE_ORDER.map((s) => {
          const n = h[KEY[s]] as number
          if (!n) return null
          return <div key={s} title={`${STATE_META[s].label}: ${n}`} style={{ width: `${(n / total) * 100}%`, background: STATE_META[s].color }} className="transition-all duration-700" />
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {STATE_ORDER.map((s) => {
          const n = h[KEY[s]] as number
          return (
            <span key={s} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: STATE_META[s].color }} />
              {STATE_META[s].label} <b className="tabular-nums">{n}</b>
            </span>
          )
        })}
      </div>
    </div>
  )
}
