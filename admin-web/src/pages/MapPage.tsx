import { useState } from 'react'

import { LiveMap } from '../components/LiveMap'
import { PersonDrawer } from '../components/PersonDrawer'
import { Empty } from '../components/ui'
import { useIncident } from '../context/IncidentContext'

export default function MapPage() {
  const { incident } = useIncident()
  const [personId, setPersonId] = useState<string | null>(null)
  if (!incident) return <Empty>No incident selected.</Empty>
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-bold">Live map</h1>
        <p className="text-sm text-slate-500">
          Location priority: live GPS, then last known ping, then registered address. Solid pins are live, dashed are stale, hollow are address-only.
        </p>
      </div>
      <LiveMap incidentId={incident.id} height="calc(100vh - 190px)" onSelectPerson={setPersonId} />
      <PersonDrawer personId={personId} onClose={() => setPersonId(null)} />
    </div>
  )
}
