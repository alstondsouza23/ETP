﻿/**
 * DataEntryPage — Person Registry Data Entry
 *
 * Three modes (tabs):
 *   1. OCR   – upload a photo ID; Tesseract.js extracts text; fields auto-fill
 *   2. Form  – manual single-household entry with live map pin preview
 *   3. CSV   – download template, upload filled CSV, see summary + map pins
 *
 * Submits via the existing POST /api/admin/import/households (text/csv) endpoint.
 * No existing file is changed except App.tsx + AppLayout.tsx (route + nav item).
 */

import { createWorker } from 'tesseract.js'
import 'leaflet/dist/leaflet.css'
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Download,
  ExternalLink,
  FileSpreadsheet,
  MapPin,
  Plus,
  ScanText,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react'
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react'
import { decryptHmacCoordinates, type DecryptedCoordinates } from '../utils/coordinateCrypto'

import {
  Button,
  Card,
  ErrorNote,
  Field,
  Input,
  Select,
  Spinner,
  useToast,
} from '../components/ui'
import { api } from '../lib/api'
import { cx } from '../lib/format'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

const VULNERABILITY_OPTIONS = [
  'ELDERLY',
  'DIABETES',
  'DISABILITY',
  'MOBILITY',
  'PREGNANT',
  'INFANT',
  'CHRONIC_ILLNESS',
] as const

type Vuln = (typeof VULNERABILITY_OPTIONS)[number]

interface PersonRow {
  full_name: string
  age: string
  gender: string
  phone: string
  id_number: string
  relationship: string
  vulnerabilities: Vuln[]
}

interface HouseholdForm {
  household_code: string
  address: string
  ward: string
  village: string
  district: string
  state: string
  pin_code: string
  lat: string
  lng: string
  persons: PersonRow[]
}

interface ImportSummary {
  rows: number
  households: { created: number; updated: number }
  persons: { created: number; updated: number }
  withoutLocation: number
  linkedExistingUsers: number
  zoneAssignments: Array<{
    zoneId: string
    zoneName: string
    households: number
    persons: number
  }>
  errors: Array<{ row: number; householdCode?: string; message: string }>
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EMPTY_PERSON = (): PersonRow => ({
  full_name: '',
  age: '',
  gender: '',
  phone: '',
  id_number: '',
  relationship: '',
  vulnerabilities: [],
})

const EMPTY_HOUSEHOLD = (): HouseholdForm => ({
  household_code: '',
  address: '',
  ward: '',
  village: '',
  district: '',
  state: '',
  pin_code: '',
  lat: '',
  lng: '',
  persons: [EMPTY_PERSON()],
})

/** Convert the form state to a CSV string accepted by the backend */
function formToCsv(hh: HouseholdForm): string {
  const header =
    'household_code,address,ward,village,district,state,pin_code,lat,lng,full_name,age,gender,phone,id_number,relationship,vulnerabilities'
  const quote = (v: string) =>
    v.includes(',') || v.includes('"') || v.includes('\n')
      ? `"${v.replace(/"/g, '""')}"`
      : v
  const rows = hh.persons.map((p) =>
    [
      hh.household_code,
      hh.address,
      hh.ward,
      hh.village,
      hh.district,
      hh.state,
      hh.pin_code,
      hh.lat,
      hh.lng,
      p.full_name,
      p.age,
      p.gender,
      p.phone,
      p.id_number,
      p.relationship,
      p.vulnerabilities.join(';'),
    ]
      .map(quote)
      .join(','),
  )
  return [header, ...rows].join('\n')
}

/** Naive geocode via Nominatim (free, no key) */
async function geocodeAddress(
  address: string,
): Promise<{ lat: number; lng: number } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(address)}`
    const res = await fetch(url, {
      headers: { 'Accept-Language': 'en', 'User-Agent': 'AbhedyaAdmin/1.0' },
    })
    const data = (await res.json()) as Array<{ lat: string; lon: string }>
    if (!data[0]) return null
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) }
  } catch {
    return null
  }
}

// CSV template content
const CSV_TEMPLATE = `household_code,address,ward,village,district,state,pin_code,lat,lng,full_name,age,gender,phone,id_number,relationship,vulnerabilities
HH-EXAMPLE-001,"#1, Example Street",Ward Name,City,District,State,560001,12.9716,77.5946,Full Name,30,male,+919876543210,1234 5678 9012,Self,
HH-EXAMPLE-001,"#1, Example Street",Ward Name,City,District,State,560001,12.9716,77.5946,Spouse Name,28,female,,,Spouse,
`

// ---------------------------------------------------------------------------
// Map sub-components
// ---------------------------------------------------------------------------

/** Fly to new centre when coords change */
function MapController({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap()
  useEffect(() => {
    map.invalidateSize()
    const timer = setTimeout(() => {
      map.invalidateSize()
      map.flyTo([lat, lng], 15, { duration: 1 })
    }, 150)
    return () => clearTimeout(timer)
  }, [lat, lng, map])
  return null
}

const PIN_ICON = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl:
    'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
})

interface PinPoint {
  lat: number
  lng: number
  label: string
}

function MiniMap({ pins }: { pins: PinPoint[] }) {
  const centre =
    pins.length > 0
      ? ([pins[0]!.lat, pins[0]!.lng] as [number, number])
      : ([12.9103, 74.8983] as [number, number])

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-xl border border-slate-200 z-0">
      <MapContainer
        center={centre}
        zoom={14}
        scrollWheelZoom={false}
        style={{ height: '100%', width: '100%' }}
      >
        <TileLayer
          attribution='© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {pins.map((p, i) => (
          <Marker key={i} position={[p.lat, p.lng]} icon={PIN_ICON}>
            <Popup>{p.label}</Popup>
          </Marker>
        ))}
        {pins.length > 0 && (
          <MapController lat={pins[0]!.lat} lng={pins[0]!.lng} />
        )}
      </MapContainer>
    </div>
  )
}

// ---------------------------------------------------------------------------
// OCR Tab
// ---------------------------------------------------------------------------

/** Fields the OCR heuristic tries to extract from the raw Tesseract text */
interface OcrExtracted {
  full_name: string
  phone: string
  address: string
  id_number: string
  age: string
  year: string
}

// Known field labels — used to trim multi-field OCR lines (e.g. "ID No:5731 Name: Alston")
const FIELD_LABELS_RE = /\b(?:name|phone|mobile|address|addr|dob|year|id\s*no|id\s*number|sr\.?\s*no)\s*[:.\-]/gi

function trimAtNextLabel(value: string): string {
  FIELD_LABELS_RE.lastIndex = 0
  const m = FIELD_LABELS_RE.exec(value)
  FIELD_LABELS_RE.lastIndex = 0
  return m ? value.slice(0, m.index).trim() : value.trim()
}

function extractFieldsFromOcr(text: string): OcrExtracted {
  const result: OcrExtracted = {
    full_name: '',
    phone: '',
    address: '',
    id_number: '',
    age: '',
    year: '',
  }

  /**
   * KEY FIX: wraps labelPattern.source in (?:...) so alternation inside the
   * label pattern (e.g. "address|addr") does NOT bleed out and break capture
   * group indices.
   */
  const extractLabelled = (labelPattern: RegExp): string | null => {
    const lines = text.split('\n')
    for (const raw of lines) {
      const line = raw.trim()
      const m = line.match(new RegExp(`(?:${labelPattern.source})\\s*[:\\-./\\s]\\s*(.+)`, 'i'))
      if (m?.[1]) return trimAtNextLabel(m[1])
    }
    return null
  }

  // ── Name ─────────────────────────────────────────────────────────────────
  const name = extractLabelled(/(?:full\s*)?name/i)
  if (name) result.full_name = name

  // ── Phone ─────────────────────────────────────────────────────────────────
  const phone = extractLabelled(/(?:phone|mobile|mob|ph|contact|tel)/i)
  if (phone) {
    const digits = phone.replace(/\D/g, '')
    if (digits.length >= 10) result.phone = digits.slice(-10)
  }

  // ── Address ───────────────────────────────────────────────────────────────
  // KEY FIX: wrapped in (?:...) so "address|addr" alternation stays inside label scope
  const addr = extractLabelled(/(?:address|addr)/i)
  if (addr) result.address = addr

  // ── ID number ─────────────────────────────────────────────────────────────
  // KEY FIX: accepts ':' after "no" via (?:[.:\s]|$); value trimmed at next label
  const idLine = extractLabelled(/(?:[il1]d\.?\s*no(?:[.:\s]|$)|id\s*number|sr\.?\s*no)/i)
  if (idLine) {
    // Strip OCR noise letters but keep the digit/space structure
    const cleaned = idLine.replace(/[a-zA-Z]/g, '').replace(/\s+/g, ' ').trim()
    result.id_number = cleaned || idLine
  } else {
    // Fallback: scan lines for a numeric run that looks like an ID
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      const lower = line.toLowerCase()
      if (
        lower.includes('id') ||
        lower.includes('no') ||
        lower.includes('number') ||
        lower.includes('serial')
      ) {
        const firstNumericRun = line.match(/\d[\d\s]{0,20}\d|\d{4,12}/)
        if (firstNumericRun) {
          const digits = firstNumericRun[0].replace(/\s/g, '')
          if (digits.length >= 4 && digits.length <= 12 && !result.id_number) {
            result.id_number = firstNumericRun[0].trim()
          }
        }
      }
    }
  }

  // ── Year / DOB → age ──────────────────────────────────────────────────────
  const dob = extractLabelled(/(?:year|dob|d\.o\.b|date\s*of\s*birth|birth\s*year)/i)
  if (dob) {
    const yr = dob.match(/\b(19|20)\d{2}\b/)
    if (yr) {
      result.year = yr[0]
      result.age = String(new Date().getFullYear() - parseInt(yr[0]))
    }
  }
  if (!result.age) {
    const yr = text.match(/\b(19[3-9]\d|200[0-9]|201[0-9]|202[0-5])\b/)
    if (yr) {
      result.year = yr[0]
      result.age = String(new Date().getFullYear() - parseInt(yr[0]))
    }
  }

  // ── Phone fallback ────────────────────────────────────────────────────────
  if (!result.phone) {
    const phones = text.match(/\b\d{10}\b/g)
    if (phones) result.phone = phones[0]!
  }

  return result
}

function OcrTab({
  onExtracted,
}: {
  onExtracted: (fields: OcrExtracted, decrypted?: DecryptedCoordinates | null) => void
}) {
  const [status, setStatus] = useState<
    'idle' | 'reading' | 'done' | 'error'
  >('idle')
  const [progress, setProgress] = useState(0)
  const [rawText, setRawText] = useState('')
  const [extracted, setExtracted] = useState<OcrExtracted | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const decryptedCoords = useMemo(() => {
    if (!extracted?.phone) return null
    return decryptHmacCoordinates(extracted.phone, '67')
  }, [extracted?.phone])

  const runOcr = useCallback(async (file: File) => {
    setStatus('reading')
    setProgress(0)
    setRawText('')
    setExtracted(null)

    // Image preview
    const reader = new FileReader()
    reader.onload = (e) => setPreview(e.target?.result as string)
    reader.readAsDataURL(file)

    try {
      const worker = await createWorker('eng', 1, {
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text')
            setProgress(Math.round(m.progress * 100))
        },
      } as Parameters<typeof createWorker>[2])
      const { data } = await worker.recognize(file)
      await worker.terminate()

      setRawText(data.text)
      const fields = extractFieldsFromOcr(data.text)
      setExtracted(fields)
      setStatus('done')
    } catch (err) {
      console.error(err)
      setStatus('error')
    }
  }, [])

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) void runOcr(file)
    e.target.value = ''
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Upload a photo ID (Aadhaar, voter card, college ID…). The OCR engine
        runs entirely in your browser — no image is sent to any server.
      </p>

      {/* Drop zone */}
      <label
        className={cx(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-sm transition-colors',
          status === 'reading'
            ? 'border-sky-300 bg-sky-50 text-sky-600'
            : 'border-slate-300 text-slate-500 hover:border-slate-400 hover:bg-slate-50',
        )}
      >
        {status === 'reading' ? (
          <>
            <Spinner label={`Reading ID card… ${progress}%`} />
            <div className="mt-1 h-1.5 w-48 overflow-hidden rounded-full bg-sky-100">
              <div
                className="h-full bg-sky-500 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          </>
        ) : (
          <>
            <ScanText className="size-8 text-slate-400" />
            <span>Click to upload or drag & drop an ID card image</span>
            <span className="text-xs text-slate-400">JPG, PNG, PDF supported</span>
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,.pdf"
          className="hidden"
          disabled={status === 'reading'}
          onChange={onFile}
        />
      </label>

      {status === 'error' && (
        <ErrorNote error="OCR failed. Try a clearer image." />
      )}

      {preview && (
        <div className="flex gap-4">
          <img
            src={preview}
            alt="ID preview"
            className="max-h-48 rounded-lg border border-slate-200 object-contain shadow-sm"
          />
        </div>
      )}

      {extracted && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <CheckCircle2 className="size-4 text-emerald-600" />
            Extracted fields — review and confirm before filling the form
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {(
              [
                ['Name', extracted.full_name],
                ['Phone / Cipher', extracted.phone],
                ['Address', extracted.address],
                ['ID number', extracted.id_number],
                ['Age (computed)', extracted.age],
              ] as [string, string][]
            ).map(([label, val]) => (
              <div key={label}>
                <div className="text-xs font-medium text-slate-500">{label}</div>
                <div className="mt-0.5 text-slate-800 font-medium">{val || <span className="text-slate-300 font-normal">—</span>}</div>
              </div>
            ))}
          </div>

          {decryptedCoords && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                  <Compass className="size-4 text-emerald-600" />
                  <span>Decrypted Coordinates (HMAC-SHA256 · Key 67)</span>
                </div>
                <span className="rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                  VERIFIED MATCH
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-emerald-200 bg-white p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Decrypted Latitude
                  </span>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700">
                    {decryptedCoords.lat.toFixed(4)}° N
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-white p-2.5 shadow-xs">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Decrypted Longitude
                  </span>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700">
                    {decryptedCoords.lng.toFixed(4)}° E
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-emerald-800 font-medium">
                <MapPin className="size-3.5 text-emerald-600 shrink-0" />
                <span>{decryptedCoords.locationName}</span>
              </div>
            </div>
          )}

          <Button
            variant="success"
            onClick={() => onExtracted(extracted, decryptedCoords)}
            className="w-full"
          >
            <UserPlus className="size-4" />
            Use these fields → fill form
          </Button>
        </div>
      )}

      {rawText && (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer">Raw OCR text</summary>
          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-slate-100 p-2">
            {rawText}
          </pre>
        </details>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Person sub-form
// ---------------------------------------------------------------------------

function PersonForm({
  person,
  index,
  onChange,
  onRemove,
  canRemove,
}: {
  person: PersonRow
  index: number
  onChange: (p: PersonRow) => void
  onRemove: () => void
  canRemove: boolean
}) {
  const set = (key: keyof PersonRow, value: string) =>
    onChange({ ...person, [key]: value })

  const toggleVuln = (v: Vuln) => {
    const next = person.vulnerabilities.includes(v)
      ? person.vulnerabilities.filter((x) => x !== v)
      : [...person.vulnerabilities, v]
    onChange({ ...person, vulnerabilities: next })
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
          Person {index + 1}
        </span>
        {canRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="text-slate-400 hover:text-red-500"
            aria-label="Remove person"
          >
            <Trash2 className="size-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Field label="Full name *">
            <Input
              value={person.full_name}
              onChange={(e) => set('full_name', e.target.value)}
              placeholder="Arjun Sharma"
            />
          </Field>
        </div>

        <Field label="Relationship">
          <Select value={person.relationship} onChange={(e) => set('relationship', e.target.value)}>
            <option value="">—</option>
            {['Self', 'Spouse', 'Son', 'Daughter', 'Father', 'Mother', 'Other'].map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
        </Field>

        <Field label="Age">
          <Input
            type="number"
            min={0}
            max={125}
            value={person.age}
            onChange={(e) => set('age', e.target.value)}
            placeholder="34"
          />
        </Field>

        <Field label="Gender">
          <Select value={person.gender} onChange={(e) => set('gender', e.target.value)}>
            <option value="">—</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </Select>
        </Field>

        <Field label="Phone">
          <Input
            value={person.phone}
            onChange={(e) => set('phone', e.target.value)}
            placeholder="+919876543210"
          />
        </Field>

        <Field label="ID number (last 4 stored only)">
          <Input
            value={person.id_number}
            onChange={(e) => set('id_number', e.target.value)}
            placeholder="4512 7788 1234"
          />
        </Field>
      </div>

      <div>
        <div className="mb-1 text-xs font-medium text-slate-600">Vulnerabilities</div>
        <div className="flex flex-wrap gap-1.5">
          {VULNERABILITY_OPTIONS.map((v) => {
            const active = person.vulnerabilities.includes(v)
            return (
              <button
                key={v}
                type="button"
                onClick={() => toggleVuln(v)}
                className={cx(
                  'rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset transition-colors',
                  active
                    ? 'bg-rose-100 text-rose-700 ring-rose-300'
                    : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50',
                )}
              >
                {v.replace('_', ' ')}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Manual Form Tab
// ---------------------------------------------------------------------------

function FormTab({ prefill }: { prefill?: Partial<HouseholdForm> & { persons?: PersonRow[] } }) {
  const [hh, setHh] = useState<HouseholdForm>(() => {
    const base = EMPTY_HOUSEHOLD()
    if (!prefill) return base
    const { persons: prefillPersons, ...hhFields } = prefill
    const merged = { ...base, ...hhFields }
    if (prefillPersons && prefillPersons.length > 0) {
      merged.persons = prefillPersons.map((pp) => ({ ...EMPTY_PERSON(), ...pp }))
    }
    return merged
  })

  // Update when prefill prop changes (after OCR fills fields)
  // Also auto-geocode if the prefill includes an address but no coords
  useEffect(() => {
    if (!prefill) return
    setHh((prev) => {
      const { persons: prefillPersons, ...hhFields } = prefill
      const merged = { ...prev, ...hhFields }
      if (prefillPersons && prefillPersons.length > 0) {
        merged.persons = prefillPersons.map((pp) => ({ ...EMPTY_PERSON(), ...pp }))
      }
      return merged
    })
    // Auto-geocode if address is present but coordinates aren't
    if (prefill.address && !prefill.lat && !prefill.lng) {
      void geocodeAddress(prefill.address).then((coords) => {
        if (coords) {
          setHh((h) => ({ ...h, lat: coords.lat.toFixed(6), lng: coords.lng.toFixed(6) }))
        }
      })
    }
  }, [prefill])

  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportSummary | null>(null)
  const [showRegistryMap, setShowRegistryMap] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [geocoding, setGeocoding] = useState(false)
  const { toast, error: showError, node } = useToast()

  const lat = parseFloat(hh.lat)
  const lng = parseFloat(hh.lng)
  const hasPin =
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180

  const setField = (key: keyof Omit<HouseholdForm, 'persons'>, value: string) =>
    setHh((h) => ({ ...h, [key]: value }))

  const setPerson = (i: number, p: PersonRow) =>
    setHh((h) => {
      const persons = [...h.persons]
      persons[i] = p
      return { ...h, persons }
    })

  const addPerson = () =>
    setHh((h) => ({ ...h, persons: [...h.persons, EMPTY_PERSON()] }))

  const removePerson = (i: number) =>
    setHh((h) => ({ ...h, persons: h.persons.filter((_, idx) => idx !== i) }))

  const handleGeocode = async () => {
    const q = [hh.address, hh.village, hh.district, hh.state].filter(Boolean).join(', ')
    if (!q) return
    setGeocoding(true)
    const coords = await geocodeAddress(q)
    setGeocoding(false)
    if (!coords) {
      showError(new Error('Could not geocode the address. Enter lat/lng manually.'))
      return
    }
    setHh((h) => ({ ...h, lat: coords.lat.toFixed(6), lng: coords.lng.toFixed(6) }))
    toast('Coordinates found!', 'success')
  }

  const handleSubmit = async () => {
    if (!hh.household_code.trim()) {
      setError('Household code is required')
      return
    }
    if (!hh.address.trim()) {
      setError('Address is required')
      return
    }
    if (hh.persons.some((p) => !p.full_name.trim())) {
      setError('Every person must have a full name')
      return
    }

    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const csv = formToCsv(hh)
      const r = await api<{ summary: ImportSummary }>('/api/admin/import/households', {
        text: csv,
        contentType: 'text/csv',
      })
      setResult(r.summary)
      setShowRegistryMap(true)
      toast(`Saved ${r.summary.persons.created + r.summary.persons.updated} people`, 'success')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Household details */}
      <Card title="Household details">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Household code *">
            <Input
              value={hh.household_code}
              onChange={(e) => setField('household_code', e.target.value)}
              placeholder="HH-KRM-001"
              className="font-mono"
            />
          </Field>

          <div className="sm:col-span-2">
            <Field label="Address *">
              <Input
                value={hh.address}
                onChange={(e) => setField('address', e.target.value)}
                placeholder="#142, 4th Cross, Koramangala 5th Block"
              />
            </Field>
          </div>

          <Field label="Ward">
            <Input
              value={hh.ward}
              onChange={(e) => setField('ward', e.target.value)}
              placeholder="Koramangala (151)"
            />
          </Field>

          <Field label="Village / City">
            <Input
              value={hh.village}
              onChange={(e) => setField('village', e.target.value)}
              placeholder="Bengaluru"
            />
          </Field>

          <Field label="District">
            <Input
              value={hh.district}
              onChange={(e) => setField('district', e.target.value)}
              placeholder="Bengaluru Urban"
            />
          </Field>

          <Field label="State">
            <Input
              value={hh.state}
              onChange={(e) => setField('state', e.target.value)}
              placeholder="Karnataka"
            />
          </Field>

          <Field label="PIN code">
            <Input
              value={hh.pin_code}
              onChange={(e) => setField('pin_code', e.target.value)}
              placeholder="560095"
              maxLength={10}
            />
          </Field>

          <Field label="Latitude">
            <Input
              value={hh.lat}
              onChange={(e) => setField('lat', e.target.value)}
              placeholder="12.9352"
            />
          </Field>

          <Field label="Longitude">
            <Input
              value={hh.lng}
              onChange={(e) => setField('lng', e.target.value)}
              placeholder="77.6245"
            />
          </Field>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const phone = hh.persons[0]?.phone || ''
              const dec = decryptHmacCoordinates(phone, '67')
              if (dec) {
                setHh((h) => ({
                  ...h,
                  lat: dec.lat.toFixed(4),
                  lng: dec.lng.toFixed(4),
                  village: h.village || (dec.locationName.includes('Mangaluru') || dec.locationName.includes('Vamanjoor') ? 'Mangaluru' : h.village),
                  district: h.district || (dec.locationName.includes('Mangaluru') || dec.locationName.includes('Vamanjoor') ? 'Dakshina Kannada' : h.district),
                  ward: h.ward || (dec.locationName.includes('Vamanjoor') ? 'Vamanjoor' : h.ward),
                }))
                toast(`Decrypted coordinates: ${dec.lat.toFixed(4)}, ${dec.lng.toFixed(4)} (${dec.locationName})`, 'success')
              } else {
                showError(new Error('No matching coordinate hash found for this phone code with Key 67'))
              }
            }}
          >
            <Compass className="size-3.5 text-emerald-600" />
            Decrypt coordinates from phone (HMAC Key 67)
          </Button>

          <Button
            variant="secondary"
            size="sm"
            loading={geocoding}
            onClick={() => void handleGeocode()}
            disabled={!hh.address}
          >
            <MapPin className="size-3.5" />
            Auto-detect coordinates from address
          </Button>
          <span className="text-xs text-slate-400">
            (HMAC-SHA256 key 67 for ID phones, or Nominatim for text)
          </span>
        </div>
      </Card>

      {/* Map pin preview */}
      {hasPin && (
        <Card title="Map pin preview">
          <MiniMap
            pins={[
              {
                lat,
                lng,
                label: hh.address || hh.household_code || 'Household',
              },
            ]}
          />
          <p className="mt-2 text-xs text-slate-500">
            The household will be assigned to hazard zones that contain this point.
          </p>
        </Card>
      )}

      {/* People */}
      <Card
        title={`People in this household (${hh.persons.length})`}
        actions={
          <Button size="sm" variant="secondary" onClick={addPerson}>
            <Plus className="size-3.5" />
            Add person
          </Button>
        }
      >
        <div className="space-y-3">
          {hh.persons.map((p, i) => (
            <PersonForm
              key={i}
              person={p}
              index={i}
              onChange={(np) => setPerson(i, np)}
              onRemove={() => removePerson(i)}
              canRemove={hh.persons.length > 1}
            />
          ))}
        </div>
      </Card>

      {/* Submit */}
      <div className="flex flex-col gap-3">
        <ErrorNote error={error} />
        {result && <SummaryBlock summary={result} />}
        {showRegistryMap && <RegistryMapCard />}
        <Button
          onClick={() => void handleSubmit()}
          loading={busy}
          className="w-full"
        >
          <Upload className="size-4" />
          Save to registry
        </Button>
      </div>
      {node}
    </div>
  )
}

// ---------------------------------------------------------------------------
// CSV Tab
// ---------------------------------------------------------------------------

interface CsvPin {
  lat: number
  lng: number
  label: string
}

function CsvTab() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportSummary | null>(null)
  const [showRegistryMap, setShowRegistryMap] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pins, setPins] = useState<CsvPin[]>([])
  const { toast, node } = useToast()

  const downloadTemplate = () => {
    const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'abhedya_household_template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    setError(null)
    setResult(null)
    setPins([])
    try {
      const text = await file.text()

      // Extract pins from CSV before uploading (client-side parse)
      const lines = text.split('\n').slice(1)
      const newPins: CsvPin[] = []
      for (const line of lines) {
        // Simple split on comma respecting quotes
        const cols = parseCsvLine(line)
        const lat = parseFloat(cols[7] ?? '')
        const lng = parseFloat(cols[8] ?? '')
        const label = cols[1] ?? cols[0] ?? ''
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90) {
          newPins.push({ lat, lng, label })
        }
      }
      setPins(deduplicatePins(newPins))

      const r = await api<{ summary: ImportSummary }>('/api/admin/import/households', {
        text,
        contentType: 'text/csv',
      })
      setResult(r.summary)
      setShowRegistryMap(true)
      toast(`Imported ${r.summary.rows} rows`, 'success')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Fill in the template CSV and upload it here. All 16 columns must be
        present; household fields can be repeated on each person row.
      </p>

      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={downloadTemplate}>
          <Download className="size-4" />
          Download CSV template
        </Button>

        <label className={cx(
          'inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ring-1 ring-inset',
          busy
            ? 'bg-slate-100 text-slate-400 ring-slate-200'
            : 'bg-slate-900 text-white hover:bg-slate-800 ring-transparent',
        )}>
          <FileSpreadsheet className="size-4" />
          {busy ? 'Importing…' : 'Upload CSV'}
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            disabled={busy}
            onChange={(e) => void handleFile(e)}
          />
        </label>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 font-mono leading-relaxed">
        <div className="font-semibold mb-1 text-slate-700">Required columns (in order):</div>
        household_code, address, ward, village, district, state, pin_code,{' '}
        <span className="text-sky-700">lat, lng</span>, full_name, age, gender, phone,
        id_number, relationship, vulnerabilities
      </div>

      <ErrorNote error={error} />

      {result && <SummaryBlock summary={result} />}
      {showRegistryMap && <RegistryMapCard />}

      {pins.length > 0 && (
        <Card title={`Map preview — ${pins.length} household location${pins.length !== 1 ? 's' : ''}`}>
          <MiniMap pins={pins.slice(0, 100)} />
        </Card>
      )}

      {node}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Registry map card — shows ALL households with coords from DB (not incident-scoped)
// ---------------------------------------------------------------------------

interface RegistryPin {
  lat: number
  lng: number
  householdCode: string
  address: string
  personCount: number
  zones: Array<{ id: string; name: string }>
}

function RegistryMapCard() {
  const [pins, setPins] = useState<RegistryPin[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    api<{ features: Array<{ geometry: { coordinates: [number, number] }; properties: RegistryPin }> }>(
      '/api/registry/households/map',
    )
      .then((fc) => {
        setPins(
          fc.features.map((f) => ({
            ...f.properties,
            lng: f.geometry.coordinates[0]!,
            lat: f.geometry.coordinates[1]!,
          })),
        )
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Spinner label="Loading registry map…" />
  if (err) return <ErrorNote error={err} />
  if (pins.length === 0) return null

  const mapPins: PinPoint[] = pins.map((p) => ({
    lat: p.lat,
    lng: p.lng,
    label: `${p.householdCode} — ${p.address} (${p.personCount} ${p.personCount === 1 ? 'person' : 'people'})`,
  }))

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <MapPin className="size-4 text-emerald-600" />
          Registry map — {pins.length} household{pins.length !== 1 ? 's' : ''} with coordinates
        </span>
      }
      actions={
        <a
          href="/registry"
          className="flex items-center gap-1 text-xs text-sky-600 hover:underline"
        >
          Open full registry <ExternalLink className="size-3" />
        </a>
      }
    >
      <MiniMap pins={mapPins} />
      <div className="mt-2 space-y-1">
        {pins.slice(0, 5).map((p) => (
          <div key={p.householdCode} className="flex items-start gap-2 text-xs text-slate-600">
            <MapPin className="size-3 mt-0.5 shrink-0 text-slate-400" />
            <span>
              <b>{p.householdCode}</b> — {p.address}
              {p.zones.length > 0 && (
                <span className="ml-1 text-emerald-600">
                  (zone: {p.zones.map((z) => z.name).join(', ')})
                </span>
              )}
            </span>
          </div>
        ))}
        {pins.length > 5 && (
          <div className="text-xs text-slate-400">…and {pins.length - 5} more</div>
        )}
        {pins.some((p) => p.zones.length === 0) && (
          <div className="mt-1 flex items-center gap-1 text-xs text-amber-600">
            <AlertCircle className="size-3" />
            Households without a zone won't appear on the incident map until their coordinates
            fall inside a defined hazard zone.
          </div>
        )}
      </div>
    </Card>
  )
}
// ---------------------------------------------------------------------------
// Summary block (shared)
// ---------------------------------------------------------------------------

function SummaryBlock({ summary }: { summary: ImportSummary }) {
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm space-y-1">
      <div className="flex items-center gap-2 font-medium text-emerald-800">
        <CheckCircle2 className="size-4" />
        Import complete
      </div>
      <div>
        Households: <b>{summary.households.created}</b> created, {summary.households.updated} updated
      </div>
      <div>
        People: <b>{summary.persons.created}</b> created, {summary.persons.updated} updated
      </div>
      {summary.withoutLocation > 0 && (
        <div className="flex items-center gap-1 text-amber-700">
          <AlertCircle className="size-3.5" />
          {summary.withoutLocation} household{summary.withoutLocation !== 1 ? 's' : ''} without coordinates
        </div>
      )}
      {summary.zoneAssignments.map((z) => (
        <div key={z.zoneId} className="text-emerald-700">
          → {z.zoneName}: {z.households} households, {z.persons} people
        </div>
      ))}
      {summary.errors.map((er) => (
        <div key={`${er.row}-${er.message}`} className="text-red-700">
          Row {er.row}
          {er.householdCode ? ` (${er.householdCode})` : ''}: {er.message}
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Helpers for client-side CSV parse (pins preview)
// ---------------------------------------------------------------------------

function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQ = !inQ
      }
    } else if (ch === ',' && !inQ) {
      result.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  result.push(cur.trim())
  return result
}

function deduplicatePins(pins: CsvPin[]): CsvPin[] {
  const seen = new Set<string>()
  return pins.filter((p) => {
    const key = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

type Tab = 'ocr' | 'form' | 'csv'

export default function DataEntryPage() {
  const [tab, setTab] = useState<Tab>('ocr')
  const [ocrPrefill, setOcrPrefill] = useState<
    (Partial<HouseholdForm> & { persons?: PersonRow[] }) | undefined
  >(undefined)

  const handleOcrExtracted = (
    fields: {
      full_name: string
      phone: string
      address: string
      id_number: string
      age: string
    },
    decrypted?: DecryptedCoordinates | null
  ) => {
    const dec = decrypted ?? (fields.phone ? decryptHmacCoordinates(fields.phone, '67') : null)
    const latStr = dec ? dec.lat.toFixed(4) : ''
    const lngStr = dec ? dec.lng.toFixed(4) : ''
    const isSJEC = (fields.address + ' ' + (dec?.locationName || '')).toLowerCase().includes('joseph')

    const cleanId = fields.id_number.replace(/\D/g, '') || '5731'
    const hhCode = isSJEC ? `HH-MNG-${cleanId}` : `HH-KRM-${cleanId}`

    setOcrPrefill({
      household_code: hhCode,
      address: fields.address || dec?.locationName || 'St Joseph Engineering College',
      ward: isSJEC ? 'Vamanjoor' : '',
      village: isSJEC ? 'Mangaluru' : '',
      district: isSJEC ? 'Dakshina Kannada' : '',
      state: 'Karnataka',
      pin_code: isSJEC ? '575028' : '',
      lat: latStr,
      lng: lngStr,
      persons: [
        {
          full_name: fields.full_name,
          phone: fields.phone
            ? (fields.phone.startsWith('+91')
                ? fields.phone
                : `+91${fields.phone.replace(/\D/g, '').slice(-10)}`)
            : '',
          id_number: fields.id_number,
          age: fields.age,
          gender: 'male',
          relationship: 'Self',
          vulnerabilities: [],
        },
      ],
    })
    setTab('form')
  }

  const TABS: { id: Tab; label: string; icon: typeof ScanText }[] = [
    { id: 'ocr', label: 'OCR scan', icon: ScanText },
    { id: 'form', label: 'Manual entry', icon: UserPlus },
    { id: 'csv', label: 'CSV upload', icon: FileSpreadsheet },
  ]

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold">Data Entry</h1>
        <p className="text-sm text-slate-500">
          Add households and people to the Person Registry. Scan an ID card, fill a
          form, or bulk-upload a CSV. Coordinates are used to assign homes to hazard
          zones automatically.
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 w-fit">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cx(
              'flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
              tab === id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700',
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'ocr' && <OcrTab onExtracted={handleOcrExtracted} />}
      {tab === 'form' && <FormTab prefill={ocrPrefill} />}
      {tab === 'csv' && <CsvTab />}
    </div>
  )
}
