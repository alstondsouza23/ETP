import { Loader2, X } from 'lucide-react'
import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, useEffect, useState } from 'react'

import { cx, STATE_META, TIER_META } from '../lib/format'
import type { PersonState, Tier } from '../lib/types'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-400',
  secondary: 'bg-white text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:text-slate-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-300',
  ghost: 'text-slate-600 hover:bg-slate-100 disabled:text-slate-300',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm',
        VARIANTS[variant],
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Card({ title, actions, children, className, padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={cx('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

export function Badge({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', className ?? 'bg-slate-100 text-slate-700 ring-slate-300')}>
      {children}
    </span>
  )
}

export function StateBadge({ state }: { state: PersonState }) {
  const m = STATE_META[state]
  return (
    <Badge className={m.badge}>
      <span className="size-1.5 rounded-full" style={{ background: m.color }} />
      {m.label}
    </Badge>
  )
}

export function TierBadge({ tier }: { tier: Tier | null | undefined }) {
  if (!tier) return <Badge>No score</Badge>
  return <Badge className={TIER_META[tier].badge}>{TIER_META[tier].label}</Badge>
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500">
      <Loader2 className="size-4 animate-spin" /> {label ?? 'Loading…'}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{children}</div>
}

export function ErrorNote({ error }: { error: string | null | undefined }) {
  if (!error) return null
  return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  )
}

const inputCls =
  'block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900 focus:outline-none'

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, props.className)} />
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputCls, 'pr-8', props.className)} />
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, props.className)} />
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[2000] flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-16" onMouseDown={onClose}>
      <div className={cx('w-full rounded-xl bg-white shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

/** Two-step confirm inside the page (no browser dialogs). */
export function ConfirmButton({
  onConfirm,
  children,
  confirmLabel = 'Confirm',
  variant = 'primary',
  size = 'md',
  disabled,
}: {
  onConfirm: () => Promise<unknown> | void
  children: ReactNode
  confirmLabel?: string
  variant?: Variant
  size?: 'sm' | 'md'
  disabled?: boolean
}) {
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = window.setTimeout(() => setArmed(false), 4000)
    return () => window.clearTimeout(t)
  }, [armed])
  if (!armed) {
    return (
      <Button variant={variant} size={size} disabled={disabled} onClick={() => setArmed(true)}>
        {children}
      </Button>
    )
  }
  return (
    <span className="inline-flex gap-1">
      <Button
        variant={variant === 'secondary' ? 'primary' : variant}
        size={size}
        loading={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onConfirm()
          } finally {
            setBusy(false)
            setArmed(false)
          }
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="ghost" size={size} onClick={() => setArmed(false)}>
        Cancel
      </Button>
    </span>
  )
}

export function Stat({ label, value, tone = 'default', sub }: { label: string; value: ReactNode; tone?: 'default' | 'danger' | 'success' | 'warn'; sub?: ReactNode }) {
  const tones = {
    default: 'text-slate-900',
    danger: 'text-red-600',
    success: 'text-emerald-600',
    warn: 'text-amber-600',
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</div>
      <div className={cx('mt-1 text-3xl font-bold tabular-nums', tones[tone])}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  )
}

export function Toast({ message, tone = 'info', onClose }: { message: string | null; tone?: 'info' | 'error' | 'success'; onClose: () => void }) {
  useEffect(() => {
    if (!message) return
    const t = window.setTimeout(onClose, 4500)
    return () => window.clearTimeout(t)
  }, [message, onClose])
  if (!message) return null
  const tones = { info: 'bg-slate-900', error: 'bg-red-600', success: 'bg-emerald-600' }
  return (
    <div className={cx('fixed right-4 bottom-4 z-[3000] max-w-sm rounded-lg px-4 py-3 text-sm text-white shadow-lg', tones[tone])}>
      {message}
    </div>
  )
}

/** Small hook for page-level toasts. */
export function useToast() {
  const [state, setState] = useState<{ message: string | null; tone: 'info' | 'error' | 'success' }>({ message: null, tone: 'info' })
  return {
    toast: (message: string, tone: 'info' | 'error' | 'success' = 'success') => setState({ message, tone }),
    error: (err: unknown) => setState({ message: err instanceof Error ? err.message : String(err), tone: 'error' }),
    node: <Toast message={state.message} tone={state.tone} onClose={() => setState((s) => ({ ...s, message: null }))} />,
  }
}
