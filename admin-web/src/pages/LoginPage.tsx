import { ShieldCheck } from 'lucide-react'
import { type FormEvent, useState } from 'react'

import { Button, ErrorNote, Field, Input } from '../components/ui'
import { useAuth } from '../context/AuthContext'

const DEMO = [
  { username: 'admin', password: 'admin123', label: 'District coordinator' },
  { username: 'rescue', password: 'rescue123', label: 'Rescue team (NDRF Alpha)' },
  { username: 'shelter', password: 'shelter123', label: 'Shelter B warden' },
]

export function LoginPage() {
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e?: FormEvent, u = username, p = password) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(u, p)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-red-950 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3 text-white">
          <div className="flex size-12 items-center justify-center rounded-xl bg-red-600">
            <ShieldCheck className="size-7" />
          </div>
          <div>
            <div className="text-2xl font-bold">Abhedya</div>
            <div className="text-sm text-slate-300">Do we know where every affected person is?</div>
          </div>
        </div>
        <form onSubmit={(e) => void submit(e)} className="space-y-4 rounded-2xl bg-white p-6 shadow-2xl">
          <h1 className="text-lg font-semibold">Staff sign in</h1>
          <Field label="Username">
            <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
          </Field>
          <Field label="Password">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          <ErrorNote error={error} />
          <Button type="submit" className="w-full" loading={busy} disabled={!username || !password}>
            Sign in
          </Button>
          <div className="border-t border-slate-100 pt-4">
            <div className="mb-2 text-xs font-medium text-slate-500">Demo accounts</div>
            <div className="grid gap-2">
              {DEMO.map((d) => (
                <button
                  type="button"
                  key={d.username}
                  onClick={() => {
                    setUsername(d.username)
                    setPassword(d.password)
                    void submit(undefined, d.username, d.password)
                  }}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"
                >
                  <span className="font-medium">{d.label}</span>
                  <span className="font-mono text-xs text-slate-500">
                    {d.username} / {d.password}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
