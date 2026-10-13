import { useMemo, useState } from 'react'
import { ArrowLeft, Building2, Edit3, Home, Plus, Save, Trash2, UserRoundCheck, UsersRound, X } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { currency } from '../../services/format'
import type { Property, PropertyUnit, Workspace, WorkspaceAction } from '../../types'

type PropertyForm = { name: string; location: string; unitsCount: string; waterRate: string; agreementFee: string; garbageFee: string }
type UnitForm = { propertyId: string; name: string; monthlyRent: string }

const emptyProperty: PropertyForm = { name: '', location: '', unitsCount: '', waterRate: '500', agreementFee: '0', garbageFee: '0' }
const emptyUnit: UnitForm = { propertyId: '', name: '', monthlyRent: '' }

export function PropertiesView({ workspace, locked, onAction, onOpenCaretakers, caretakerMode = false }: { workspace: Workspace; locked: boolean; onAction: WorkspaceAction; onOpenCaretakers?: () => void; caretakerMode?: boolean }) {
  const [propertyForm, setPropertyForm] = useState(emptyProperty)
  const [editingProperty, setEditingProperty] = useState<string | null>(null)
  const [unitForm, setUnitForm] = useState(emptyUnit)
  const [editingUnit, setEditingUnit] = useState<{ propertyId: string; unitId: string } | null>(null)
  const [showPropertyForm, setShowPropertyForm] = useState(false)
  const [coOwnerForm, setCoOwnerForm] = useState({ name: '', email: '', phone: '' })
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([])
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null)
  const [detailPropertyId, setDetailPropertyId] = useState<string | null>(null)
  const [bulkCharges, setBulkCharges] = useState({ monthlyRent: '' })
  const selectedProperty = useMemo(() => workspace.properties.find((item) => item.id === unitForm.propertyId), [unitForm.propertyId, workspace.properties])
  const detailProperty = workspace.properties.find((item) => item.id === detailPropertyId)
  const caretakerName = (property: Property) => workspace.caretakers.find((caretaker) => caretaker.id === property.caretakerId)?.fullName || 'Unassigned'

  const startProperty = (property?: Property) => {
    setEditingProperty(property?.id || null)
    setPropertyForm(property ? {
      name: property.name,
      location: property.location,
      unitsCount: '',
      waterRate: String(property.waterRate ?? 500),
      agreementFee: String(property.agreementFee ?? 0),
      garbageFee: String(property.garbageFee ?? 0)
    } : emptyProperty)
    setShowPropertyForm(true)
  }

  const submitProperty = async () => {
    const values = {
      ...propertyForm,
      waterRate: Number(propertyForm.waterRate),
      agreementFee: Number(propertyForm.agreementFee),
      garbageFee: Number(propertyForm.garbageFee)
    }
    const payload = editingProperty
      ? { name: values.name, location: values.location, waterRate: values.waterRate, agreementFee: values.agreementFee, garbageFee: values.garbageFee }
      : values
    const ok = await onAction(editingProperty ? `/properties/${editingProperty}` : '/properties', payload, editingProperty ? 'PUT' : 'POST')
    if (ok) { setShowPropertyForm(false); setEditingProperty(null); setPropertyForm(emptyProperty) }
  }

  const addCoOwner = async (propertyId: string) => {
    const ok = await onAction(`/properties/${propertyId}/co-owners`, coOwnerForm)
    if (ok) setCoOwnerForm({ name: '', email: '', phone: '' })
  }

  const startUnit = (property: Property, unit?: PropertyUnit) => {
    setEditingUnit(unit ? { propertyId: property.id, unitId: unit.id } : null)
    setUnitForm(unit ? { propertyId: property.id, name: unit.name, monthlyRent: String(unit.monthlyRent) } : { ...emptyUnit, propertyId: property.id })
  }

  const submitUnit = async () => {
    if (!unitForm.propertyId) return
    const path = editingUnit ? `/properties/${editingUnit.propertyId}/units/${editingUnit.unitId}` : `/properties/${unitForm.propertyId}/units`
    const payload = caretakerMode && editingUnit ? { name: unitForm.name } : unitForm
    const ok = await onAction(path, payload, editingUnit ? 'PUT' : 'POST')
    if (ok) { setEditingUnit(null); setUnitForm(emptyUnit) }
  }

  const submitBulkCharges = async (propertyId: string) => {
    const ok = await onAction(`/properties/${propertyId}/units/bulk-charges`, {
      unitIds: selectedUnitIds,
      monthlyRent: bulkCharges.monthlyRent
    }, 'PATCH')
    if (ok) {
      setSelectedUnitIds([])
      setBulkCharges({ monthlyRent: '' })
    }
  }

  return (
    <div className="page-stack">
      <section className="toolbar-band">
        <div><span className="eyebrow">Portfolio structure</span><h2>{workspace.properties.length} properties · {workspace.summary.units} units</h2></div>
        {!caretakerMode && workspace.currentUser.role === 'landlord' && <button className="primary-button" onClick={() => startProperty()} disabled={locked}><Plus size={17} /> Add property</button>}
      </section>

      {showPropertyForm && <section className="panel form-panel">
        <SectionHeading title={editingProperty ? 'Edit property' : 'New property'} action={<button className="icon-button" title="Close" onClick={() => setShowPropertyForm(false)}><X size={18} /></button>} />
        <div className="form-grid three-columns">
          <label><span>Property name</span><input value={propertyForm.name} onChange={(event) => setPropertyForm({ ...propertyForm, name: event.target.value })} /></label>
          <label><span>Location</span><input value={propertyForm.location} onChange={(event) => setPropertyForm({ ...propertyForm, location: event.target.value })} /></label>
          {!editingProperty && <label><span>Number of units</span><input type="number" min="1" step="1" placeholder="e.g. 10" value={propertyForm.unitsCount} onChange={(event) => setPropertyForm({ ...propertyForm, unitsCount: event.target.value })} required /></label>}
        </div>
        <SectionHeading title="Property charges" description="These rates apply to every unit. Caretakers and tenants cannot change them." />
        <div className="form-grid three-columns">
          <label><span>Water rate per unit (KES)</span><input type="number" min="0" step="0.01" value={propertyForm.waterRate} onChange={(event) => setPropertyForm({ ...propertyForm, waterRate: event.target.value })} required /></label>
          <label><span>One-time agreement fee (KES)</span><input type="number" min="0" step="0.01" value={propertyForm.agreementFee} onChange={(event) => setPropertyForm({ ...propertyForm, agreementFee: event.target.value })} required /></label>
          <label><span>Garbage charge per month (KES)</span><input type="number" min="0" step="0.01" value={propertyForm.garbageFee} onChange={(event) => setPropertyForm({ ...propertyForm, garbageFee: event.target.value })} required /></label>
        </div>
        <div className="form-actions"><button className="primary-button" onClick={() => void submitProperty()}><Save size={17} /> Save property</button></div>
      </section>}

      {unitForm.propertyId && <section className="panel form-panel">
        <SectionHeading title={editingUnit ? 'Edit unit' : `Add unit to ${selectedProperty?.name || 'property'}`} action={<button className="icon-button" title="Close" onClick={() => { setEditingUnit(null); setUnitForm(emptyUnit) }}><X size={18} /></button>} />
        <div className={caretakerMode ? 'form-grid' : 'form-grid two-columns'}>
          <label><span>Unit name</span><input value={unitForm.name} onChange={(event) => setUnitForm({ ...unitForm, name: event.target.value })} /></label>
          {!caretakerMode && <label><span>Monthly rent</span><input type="number" min="0" value={unitForm.monthlyRent} onChange={(event) => setUnitForm({ ...unitForm, monthlyRent: event.target.value })} /></label>}
        </div>
        <div className="form-actions"><button className="primary-button" onClick={() => void submitUnit()}><Save size={17} /> Save unit</button></div>
      </section>}

      {workspace.properties.length === 0 ? <EmptyState><Building2 size={28} /><strong>No properties yet</strong><span>Add the first property to begin.</span></EmptyState> : !detailProperty ? <section className="panel">
        <SectionHeading title="Properties" description="Select a property to view its units and charges." />
        <div className="table-wrap"><table className="data-table property-summary-table"><thead><tr><th>S/No</th><th>Property name</th><th>Location</th><th>No. of units</th><th>Vacant units</th><th>Leased units</th><th>Caretaker</th></tr></thead><tbody>
          {workspace.properties.map((property, index) => {
            const leasedUnits = property.units.filter((unit) => unit.occupied).length
            return <tr key={property.id} className="clickable-row" tabIndex={0} onClick={() => setDetailPropertyId(property.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setDetailPropertyId(property.id) }}>
              <td>{index + 1}</td><td><strong>{property.name}</strong></td><td>{property.location}</td><td>{property.units.length}</td><td><span className="status-badge vacant">{property.units.length - leasedUnits}</span></td><td><span className="status-badge occupied">{leasedUnits}</span></td><td>{caretakerName(property)}</td>
            </tr>
          })}
        </tbody></table></div>
      </section> : <section className="panel">
        <SectionHeading title={detailProperty.name} description={`${detailProperty.location} · ${detailProperty.units.filter((unit) => unit.occupied).length}/${detailProperty.units.length} leased`} action={<div className="row-actions"><button className="secondary-button" onClick={() => setDetailPropertyId(null)}><ArrowLeft size={16} /> Back to properties</button>{!caretakerMode && <><button className="secondary-button" onClick={() => startProperty(detailProperty)} disabled={locked}><Edit3 size={16} /> Edit property</button><button className="primary-button" onClick={() => startUnit(detailProperty)} disabled={locked}><Plus size={16} /> Add unit</button></>}</div>} />
        {!caretakerMode && <section className="co-owner-panel">
          <div className="co-owner-heading"><UsersRound size={17} /><strong>Co-owners</strong></div>
          {detailProperty.coOwners?.length ? <div className="co-owner-list">{detailProperty.coOwners.map((owner) => <div className="co-owner-item" key={owner.id}>
            <div><strong>{owner.name}</strong><span>{owner.email} · {owner.phone}</span><small>{owner.profileCompleted ? 'Account active' : 'Invitation pending'}</small></div>
            {!locked && <button className="icon-button danger" type="button" title={`Remove ${owner.name}`} aria-label={`Remove ${owner.name}`} onClick={() => { if (window.confirm(`Remove ${owner.name} from ${detailProperty.name}?`)) void onAction(`/properties/${detailProperty.id}/co-owners/${owner.id}`, {}, 'DELETE') }}><Trash2 size={16} /></button>}
          </div>)}</div> : <p className="muted">No co-owners have been invited yet.</p>}
          {!locked && <div className="co-owner-invite-form">
            <label><span>Full name</span><input value={coOwnerForm.name} onChange={(event) => setCoOwnerForm({ ...coOwnerForm, name: event.target.value })} placeholder="Full name" /></label>
            <label><span>Email address</span><input type="email" value={coOwnerForm.email} onChange={(event) => setCoOwnerForm({ ...coOwnerForm, email: event.target.value })} placeholder="name@example.com" /></label>
            <label><span>Phone number</span><input type="tel" value={coOwnerForm.phone} onChange={(event) => setCoOwnerForm({ ...coOwnerForm, phone: event.target.value })} placeholder="Phone number" /></label>
            <button className="primary-button" type="button" disabled={!coOwnerForm.name.trim() || !coOwnerForm.email.trim() || !coOwnerForm.phone.trim()} onClick={() => void addCoOwner(detailProperty.id)}><Plus size={16} /> Invite co-owner</button>
          </div>}
        </section>}
        {!caretakerMode && <div className="assignment-row"><UserRoundCheck size={17} /><span>Caretaker</span>{workspace.caretakers.length > 0 ? <select aria-label={`Caretaker for ${detailProperty.name}`} value={detailProperty.caretakerId || ''} onChange={(event) => void onAction(`/properties/${detailProperty.id}/assign-caretaker`, { caretakerId: event.target.value })} disabled={locked}><option value="">Unassigned</option>{workspace.caretakers.map((caretaker) => <option key={caretaker.id} value={caretaker.id}>{caretaker.fullName}</option>)}</select> : <span className="muted">No caretaker accounts yet.</span>}</div>}
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Unit</th><th>Status</th><th>Tenant</th><th>Monthly rent</th><th>Water rate</th><th>Garbage</th><th>Actions</th></tr></thead><tbody>
          {detailProperty.units.map((unit) => <tr key={unit.id}><td><Home size={15} /> {unit.name}</td><td><span className={`status-badge ${unit.occupied ? 'occupied' : 'vacant'}`}>{unit.occupied ? 'Leased' : 'Vacant'}</span></td><td>{unit.tenantId ? workspace.tenants.find((tenant) => tenant.id === unit.tenantId)?.fullName || 'Tenant' : '—'}</td><td>{currency.format(unit.monthlyRent)}</td><td>{currency.format(unit.waterRate)}</td><td>{unit.garbageFee ? currency.format(unit.garbageFee) : 'Optional / off'}</td><td><div className="row-actions"><button className="icon-button" title={caretakerMode ? 'Rename unit' : 'Edit unit'} onClick={() => startUnit(detailProperty, unit)} disabled={locked}><Edit3 size={16} /></button>{!caretakerMode && <button className="icon-button danger" title="Delete unit" disabled={locked || unit.occupied} onClick={() => { if (window.confirm(`Delete unit ${unit.name}?`)) void onAction(`/properties/${detailProperty.id}/units/${unit.id}`, {}, 'DELETE') }}><Trash2 size={16} /></button>}</div></td></tr>)}
          {detailProperty.units.length === 0 && <tr><td colSpan={7}>No units added.</td></tr>}
        </tbody></table></div>
      </section>} {detailPropertyId === '__legacy__' && workspace.properties.map((property) => (
        <section className="panel" key={property.id}>
          <SectionHeading title={property.name} description={`${property.location} · ${property.units.filter((unit) => unit.occupied).length}/${property.units.length} occupied`} action={<div className="row-actions">
            {!caretakerMode && <button className="icon-button" title="Add unit" onClick={() => startUnit(property)} disabled={locked}><Plus size={17} /></button>}
            {!caretakerMode && <button className="icon-button" title="Edit property" onClick={() => startProperty(property)} disabled={locked}><Edit3 size={17} /></button>}
            {!caretakerMode && <button className="icon-button danger" title="Delete property" disabled={locked} onClick={() => { if (window.confirm(`Delete ${property.name}?`)) void onAction(`/properties/${property.id}`, {}, 'DELETE') }}><Trash2 size={17} /></button>}
          </div>} />
          {!caretakerMode && <div className="assignment-row"><UserRoundCheck size={17} /><span>Caretaker</span>{workspace.caretakers.length > 0 ? <select aria-label={`Caretaker for ${property.name}`} value={property.caretakerId || ''} onChange={(event) => void onAction(`/properties/${property.id}/assign-caretaker`, { caretakerId: event.target.value })} disabled={locked}><option value="">Unassigned</option>{workspace.caretakers.map((caretaker) => <option key={caretaker.id} value={caretaker.id}>{caretaker.fullName}</option>)}</select> : <><span className="muted">No caretaker accounts yet.</span><button className="secondary-button" onClick={onOpenCaretakers} disabled={locked}>Create caretaker</button></>}</div>}
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Unit</th><th>Status</th><th>Rent</th><th>Water rate</th><th>Garbage</th><th aria-label="Actions" /></tr></thead><tbody>
            {property.units.map((unit) => <tr key={unit.id}><td>{caretakerMode ? <><Home size={15} /> {unit.name}</> : <label className="checkbox-label"><input type="checkbox" checked={selectedUnitIds.includes(unit.id)} onChange={() => { if (selectedPropertyId && selectedPropertyId !== property.id) setSelectedUnitIds([]); setSelectedPropertyId(property.id); setSelectedUnitIds((current) => current.includes(unit.id) ? current.filter((id) => id !== unit.id) : [...current, unit.id]) }} disabled={locked} /><Home size={15} /> {unit.name}</label>}</td><td><span className={`status-badge ${unit.occupied ? 'occupied' : 'vacant'}`}>{unit.occupied ? 'Occupied' : 'Vacant'}</span></td><td>{currency.format(unit.monthlyRent)}</td><td>{currency.format(unit.waterRate)}</td><td>{unit.garbageFee ? currency.format(unit.garbageFee) : 'Optional / off'}</td><td>{!caretakerMode && <div className="row-actions"><button className="icon-button" title="Edit unit" onClick={() => startUnit(property, unit)} disabled={locked}><Edit3 size={16} /></button><button className="icon-button danger" title="Delete unit" disabled={locked || unit.occupied} onClick={() => { if (window.confirm(`Delete unit ${unit.name}?`)) void onAction(`/properties/${property.id}/units/${unit.id}`, {}, 'DELETE') }}><Trash2 size={16} /></button></div>}</td></tr>)}
            {property.units.length === 0 && <tr><td colSpan={6}>No units added.</td></tr>}
          </tbody></table></div>
          {!caretakerMode && selectedUnitIds.length > 0 && selectedPropertyId === property.id && <div className="panel form-panel"><SectionHeading title={`Set rent for ${selectedUnitIds.length} selected units`} /><div className="form-grid"><label><span>Monthly rent</span><input type="number" min="0" value={bulkCharges.monthlyRent} onChange={(event) => setBulkCharges({ ...bulkCharges, monthlyRent: event.target.value })} /></label></div><div className="form-actions"><button className="primary-button" disabled={locked || !bulkCharges.monthlyRent} onClick={() => void submitBulkCharges(property.id)}><Save size={17} /> Apply rent</button></div></div>}
        </section>
      ))}
    </div>
  )
}
