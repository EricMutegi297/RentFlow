import { useMemo, useState, type FormEvent } from 'react'
import { ArrowLeftRight, Building2, CheckCircle2, Download, Edit3, KeyRound, Plus, Printer, Save, Search, Trash2, Upload, UserMinus, Users, X, XCircle } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { currency, propertyName, shortDate } from '../../services/format'
import { ApiError, apiRequest, downloadProtected } from '../../services/api'
import { parseCsv } from '../../services/csv'
import type { Caretaker, Tenant, Workspace, WorkspaceAction } from '../../types'

type TenantForm = {
  propertyId: string; unitId: string; firstName: string; lastName: string; username: string; fullName: string; idNumber: string; phone: string; email: string; password: string
  rentDueDate: string; leaseStart: string; leaseEnd: string; monthlyRent: string; depositAmount: string; leaseDocumentUrl: string
}
type CaretakerForm = { firstName: string; lastName: string; username: string; propertyId: string; propertyIds: string[]; fullName: string; phone: string; email: string; password: string }

const today = new Date().toISOString().slice(0, 10)
const emptyTenant: TenantForm = { propertyId: '', unitId: '', firstName: '', lastName: '', username: '', fullName: '', idNumber: '', phone: '', email: '', password: '', rentDueDate: '5', leaseStart: today, leaseEnd: '', monthlyRent: '', depositAmount: '0', leaseDocumentUrl: '' }
const emptyCaretaker: CaretakerForm = { firstName: '', lastName: '', username: '', propertyId: '', propertyIds: [], fullName: '', phone: '', email: '', password: '' }
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const usernamePattern = /^[a-zA-Z0-9_.-]+$/
const tenantCsvHeaders = ['propertyId', 'propertyName', 'unitId', 'unitName', 'firstName', 'lastName', 'username', 'idNumber', 'phone', 'email', 'rentDueDate', 'leaseStart', 'leaseEnd', 'monthlyRent', 'depositAmount', 'leaseDocumentUrl']

type TenantImportResult = { rowNumber: number; tenantName?: string; status: 'imported' | 'failed'; message: string; invitationUrl?: string }

function parseTenantCsv(text: string) {
  const rows = parseCsv(text)
  const headerRow = rows[0]
  if (!headerRow) throw new Error('The CSV file is empty.')
  const aliases: Record<string, string> = {
    property: 'propertyName',
    propertyid: 'propertyId',
    propertyname: 'propertyName',
    unit: 'unitName',
    unitid: 'unitId',
    unitname: 'unitName',
    firstname: 'firstName',
    lastname: 'lastName',
    idnumber: 'idNumber',
    rentduedate: 'rentDueDate',
    leasestart: 'leaseStart',
    leaseend: 'leaseEnd',
    monthlyrent: 'monthlyRent',
    depositamount: 'depositAmount',
    leasedocumenturl: 'leaseDocumentUrl'
  }
  const headers = headerRow.map((header) => {
    const key = header.trim().toLowerCase().replace(/[\s_-]+/g, '')
    return aliases[key] || key
  })
  if (new Set(headers).size !== headers.length) throw new Error('The CSV file contains duplicate column names.')
  const hasProperty = headers.includes('propertyId') || headers.includes('propertyName')
  const hasUnit = headers.includes('unitId') || headers.includes('unitName')
  const required = ['firstName', 'lastName', 'username', 'idNumber', 'phone', 'email', 'leaseEnd', 'monthlyRent']
  const missing = required.filter((header) => !headers.includes(header))
  if (!hasProperty) missing.push('propertyId or propertyName')
  if (!hasUnit) missing.push('unitId or unitName')
  if (missing.length) throw new Error(`Missing CSV columns: ${missing.join(', ')}.`)

  const dataRows = rows.slice(1)
  if (dataRows.length === 0) throw new Error('The CSV file has no tenant rows.')
  if (dataRows.length > 100) throw new Error('Import at most 100 tenants at a time.')
  return dataRows.map((values, index) => {
    const record: Record<string, string | number> = { _rowNumber: index + 2 }
    headers.forEach((header, column) => { record[header] = values[column] || '' })
    return record
  })
}

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`
}

export function PeopleView({ workspace, locked, onAction, onRefresh, caretakerMode = false, initialTab = 'tenants' }: { workspace: Workspace; locked: boolean; onAction: WorkspaceAction; onRefresh: () => void; caretakerMode?: boolean; initialTab?: 'tenants' | 'caretakers' }) {
  const [tab, setTab] = useState<'tenants' | 'caretakers'>(initialTab)
  const [tenantForm, setTenantForm] = useState(emptyTenant)
  const [tenantFormError, setTenantFormError] = useState('')
  const [identityReviewError, setIdentityReviewError] = useState('')
  const [caretakerForm, setCaretakerForm] = useState(emptyCaretaker)
  const [editingTenant, setEditingTenant] = useState<string | null>(null)
  const [editingCaretaker, setEditingCaretaker] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [caretakerFormError, setCaretakerFormError] = useState('')
  const [assignmentCaretakerId, setAssignmentCaretakerId] = useState<string | null>(null)
  const [assignmentPropertyIds, setAssignmentPropertyIds] = useState<string[]>([])
  const [assignmentError, setAssignmentError] = useState('')
  const [pendingAssignmentEmail, setPendingAssignmentEmail] = useState('')
  const [transferCaretakerId, setTransferCaretakerId] = useState<string | null>(null)
  const [transferSourcePropertyId, setTransferSourcePropertyId] = useState('')
  const [transferTargetPropertyId, setTransferTargetPropertyId] = useState('')
  const [transferError, setTransferError] = useState('')
  const [tenantSearch, setTenantSearch] = useState('')
  const [tenantFilter, setTenantFilter] = useState<'all' | 'arrears' | 'current' | 'vacated'>('all')
  const [importOpen, setImportOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [importMessage, setImportMessage] = useState('')
  const [importResults, setImportResults] = useState<TenantImportResult[]>([])
  const tenantImportAllowed = caretakerMode || workspace.currentUser.role === 'landlord'
  const tenantInvitationMode = workspace.currentUser.role === 'caretaker'
  const pendingCaretaker = workspace.caretakers.find((item) => item.email.toLowerCase() === pendingAssignmentEmail.toLowerCase())
  const assignmentCaretaker = workspace.caretakers.find((item) => item.id === assignmentCaretakerId)
  const assignableProperties = assignmentCaretaker
    ? workspace.properties.filter((property) => !property.caretakerId || property.caretakerId === assignmentCaretaker.id)
    : []
  const transferCaretaker = workspace.caretakers.find((item) => item.id === transferCaretakerId)
  const transferCaretakerPropertyIds = transferCaretaker
    ? (transferCaretaker.propertyIds || (transferCaretaker.propertyId ? [transferCaretaker.propertyId] : []))
    : []
  const transferSourceProperties = workspace.properties.filter((property) => transferCaretakerPropertyIds.includes(property.id))
  const transferTargetProperties = workspace.properties.filter((property) => property.id !== transferSourcePropertyId && property.caretakerId !== transferCaretakerId)
  const transferSourceProperty = workspace.properties.find((property) => property.id === transferSourcePropertyId)
  const transferTargetProperty = workspace.properties.find((property) => property.id === transferTargetPropertyId)
  const transferTargetCaretaker = workspace.caretakers.find((caretaker) => caretaker.id === transferTargetProperty?.caretakerId)
  const availableUnits = useMemo(() => workspace.properties.find((property) => property.id === tenantForm.propertyId)?.units.filter((unit) => !unit.occupied || unit.tenantId === editingTenant) || [], [editingTenant, tenantForm.propertyId, workspace.properties])
  const visibleTenants = useMemo(() => workspace.tenants.filter((tenant) => {
    const totalDue = Number(tenant.balance || 0) + Number(tenant.waterBalance || 0) + Number(tenant.garbageBalance || 0) + Number(tenant.depositBalance || 0) + Number(tenant.agreementFeeBalance || 0)
    const matchesSearch = `${tenant.fullName} ${tenant.phone} ${tenant.email}`.toLowerCase().includes(tenantSearch.toLowerCase().trim())
    const matchesFilter = tenantFilter === 'all'
      || (tenantFilter === 'arrears' && totalDue > 0 && tenant.status !== 'vacated')
      || (tenantFilter === 'current' && totalDue <= 0 && tenant.status !== 'vacated')
      || (tenantFilter === 'vacated' && tenant.status === 'vacated')
    return matchesSearch && matchesFilter
  }), [tenantFilter, tenantSearch, workspace.tenants])

  const closeAssignment = () => {
    setAssignmentCaretakerId(null)
    setAssignmentPropertyIds([])
    setAssignmentError('')
  }
  const closeTransfer = () => {
    setTransferCaretakerId(null)
    setTransferSourcePropertyId('')
    setTransferTargetPropertyId('')
    setTransferError('')
  }
  const startAssignment = (caretaker: Caretaker) => {
    setPendingAssignmentEmail('')
    closeTransfer()
    setAssignmentCaretakerId(caretaker.id)
    setAssignmentPropertyIds(caretaker.propertyIds || (caretaker.propertyId ? [caretaker.propertyId] : []))
    setAssignmentError('')
  }
  const startTransfer = (caretaker: Caretaker) => {
    const propertyIds = caretaker.propertyIds || (caretaker.propertyId ? [caretaker.propertyId] : [])
    closeAssignment()
    setPendingAssignmentEmail('')
    setTransferCaretakerId(caretaker.id)
    setTransferSourcePropertyId(propertyIds[0] || '')
    setTransferTargetPropertyId('')
    setTransferError('')
  }

  const startTenant = (tenant?: Tenant) => {
    setCaretakerFormError('')
    setTenantFormError('')
    setImportOpen(false)
    setTab('tenants'); setFormOpen(true); setEditingTenant(tenant?.id || null)
    const names = tenant?.fullName.trim().split(/\s+/) || []
    setTenantForm(tenant ? { propertyId: tenant.propertyId, unitId: tenant.unitId, firstName: tenant.firstName || names[0] || '', lastName: tenant.lastName || names.slice(1).join(' '), username: tenant.username || '', fullName: tenant.fullName, idNumber: tenant.idNumber || '', phone: tenant.phone, email: tenant.email, password: '', rentDueDate: tenant.rentDueDate, leaseStart: tenant.leaseStart, leaseEnd: tenant.leaseEnd, monthlyRent: String(tenant.monthlyRent), depositAmount: String(tenant.depositAmount || 0), leaseDocumentUrl: tenant.leaseDocumentUrl || '' } : { ...emptyTenant, propertyId: workspace.properties[0]?.id || '' })
  }
  const startCaretaker = (caretaker?: Caretaker) => {
    setCaretakerFormError('')
    setPendingAssignmentEmail('')
    closeAssignment()
    closeTransfer()
    setTab('caretakers'); setFormOpen(true); setEditingCaretaker(caretaker?.id || null)
    const propertyIds = caretaker?.propertyIds || (caretaker?.propertyId ? [caretaker.propertyId] : [])
    const nameParts = caretaker?.fullName.trim().split(/\s+/) || []
    setCaretakerForm(caretaker ? { firstName: caretaker.firstName || nameParts[0] || '', lastName: caretaker.lastName || nameParts.slice(1).join(' '), username: caretaker.username || '', propertyId: propertyIds[0] || '', propertyIds, fullName: caretaker.fullName, phone: caretaker.phone, email: caretaker.email, password: '' } : { ...emptyCaretaker })
  }
  const closeForm = () => { setFormOpen(false); setEditingTenant(null); setEditingCaretaker(null); setCaretakerFormError(''); setTenantFormError('') }
  const downloadTenantTemplate = () => {
    const availableUnits = workspace.properties.flatMap((property) => property.units
      .filter((unit) => !unit.occupied && !workspace.tenants.some((tenant) => tenant.unitId === unit.id && tenant.status !== 'vacated'))
      .map((unit) => [
        property.id, property.name, unit.id, unit.name, '', '', '', '', '', '', '5', today, '', unit.monthlyRent, unit.monthlyRent, ''
      ]))
    const csvRows = [tenantCsvHeaders, ...(availableUnits.length ? availableUnits : [Array(tenantCsvHeaders.length).fill('')])]
    const csv = `\uFEFF${csvRows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'nyumbara-tenants-template.csv'
    link.click()
    URL.revokeObjectURL(url)
  }
  const submitTenantImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!importFile || importing) return
    setImporting(true)
    setImportError('')
    setImportMessage('')
    setImportResults([])
    try {
      if (importFile.size > 1024 * 1024) throw new Error('The CSV file must be 1 MB or smaller.')
      const rows = parseTenantCsv(await importFile.text())
      const response = await apiRequest<{ message: string; importedCount: number; failedCount: number; results: TenantImportResult[] }>(
        `/landlords/${encodeURIComponent(workspace.landlord.id)}/tenants/import`,
        { method: 'POST', body: JSON.stringify({ rows }) },
        120000
      )
      setImportMessage(response.message)
      setImportResults(response.results)
      if (response.importedCount > 0) onRefresh()
    } catch (error) {
      setImportError(error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Tenant import failed.')
    } finally {
      setImporting(false)
    }
  }
  const submitTenant = async () => {
    if (!tenantForm.leaseEnd) {
      setTenantFormError('Lease end date is required.')
      return
    }
    if (tenantForm.leaseEnd <= tenantForm.leaseStart) {
      setTenantFormError('Lease end date must be after the lease start date.')
      return
    }
    setTenantFormError('')
    const ok = await onAction(editingTenant ? `/tenants/${editingTenant}` : '/tenants', tenantForm, editingTenant ? 'PUT' : 'POST')
    if (ok) closeForm()
  }
  const reviewTenantIdentity = async (tenant: Tenant, status: 'approved' | 'rejected') => {
    setIdentityReviewError('')
    await onAction(`/tenants/${encodeURIComponent(tenant.id)}/identity-review`, { status }, 'PATCH')
  }
  const downloadTenantIdentity = async (tenant: Tenant) => {
    const document = tenant.documents?.find((item) =>
      item.id === tenant.identityVerificationDocumentId && item.category === 'tenant-id'
    )
    if (!document) {
      setIdentityReviewError(`No current ID image is available for ${tenant.fullName}.`)
      return
    }
    setIdentityReviewError('')
    try {
      const { downloadUrl } = await apiRequest<{ downloadUrl: string }>(
        `/landlords/${encodeURIComponent(workspace.landlord.id)}/documents/${encodeURIComponent(document.id)}/download-url`
      )
      await downloadProtected(downloadUrl, document.filename)
    } catch (downloadError) {
      setIdentityReviewError(downloadError instanceof Error ? downloadError.message : 'The ID image could not be downloaded.')
    }
  }
  const submitCaretaker = async () => {
    setCaretakerFormError('')
    const trimmed = {
      firstName: caretakerForm.firstName.trim(),
      lastName: caretakerForm.lastName.trim(),
      username: caretakerForm.username.trim(),
      fullName: caretakerForm.fullName.trim(),
      phone: caretakerForm.phone.trim(),
      email: caretakerForm.email.trim()
    }
    if (!trimmed.phone || !trimmed.email || (!editingCaretaker && (!trimmed.firstName || !trimmed.lastName || !trimmed.username))) {
      setCaretakerFormError(editingCaretaker ? 'Phone and email are required.' : 'First name, last name, username, phone and email are required.')
      return
    }
    if (!emailPattern.test(trimmed.email)) {
      setCaretakerFormError('Enter a valid email address.')
      return
    }
    if (!editingCaretaker && (trimmed.username.length < 3 || !usernamePattern.test(trimmed.username))) {
      setCaretakerFormError('Username must be at least 3 characters and use only letters, numbers, dots, underscores or hyphens.')
      return
    }
    const payload = editingCaretaker
      ? {
          phone: trimmed.phone,
          email: trimmed.email,
          propertyId: caretakerForm.propertyId,
          propertyIds: caretakerForm.propertyIds,
          ...(trimmed.fullName ? { fullName: trimmed.fullName } : {}),
          ...(trimmed.firstName ? { firstName: trimmed.firstName } : {}),
          ...(trimmed.lastName ? { lastName: trimmed.lastName } : {}),
          ...(trimmed.username ? { username: trimmed.username } : {}),
          ...(caretakerForm.password ? { password: caretakerForm.password } : {})
        }
      : {
          firstName: trimmed.firstName,
          lastName: trimmed.lastName,
          username: trimmed.username,
          phone: trimmed.phone,
          email: trimmed.email
        }
    const ok = await onAction(editingCaretaker ? `/caretakers/${editingCaretaker}` : '/caretakers', payload, editingCaretaker ? 'PUT' : 'POST')
    if (ok) {
      const createdEmail = !editingCaretaker ? trimmed.email : ''
      closeForm()
      if (createdEmail) setPendingAssignmentEmail(createdEmail)
    }
  }
  const saveAssignment = async () => {
    if (!assignmentCaretaker) return
    if (assignmentPropertyIds.length === 0) {
      setAssignmentError('Select at least one available property.')
      return
    }
    setAssignmentError('')
    const ok = await onAction(`/caretakers/${assignmentCaretaker.id}`, {
      fullName: assignmentCaretaker.fullName,
      phone: assignmentCaretaker.phone,
      email: assignmentCaretaker.email,
      propertyIds: assignmentPropertyIds
    }, 'PUT')
    if (ok) closeAssignment()
  }
  const saveTransfer = async () => {
    if (!transferCaretaker) return
    if (!transferSourcePropertyId || !transferTargetPropertyId) {
      setTransferError('Select both the current property and the destination property.')
      return
    }
    setTransferError('')
    const ok = await onAction(`/caretakers/${transferCaretaker.id}/transfer`, {
      sourcePropertyId: transferSourcePropertyId,
      targetPropertyId: transferTargetPropertyId
    }, 'POST')
    if (ok) closeTransfer()
  }

  return <div className="page-stack">
    {!caretakerMode && <div className="segmented-control"><button className={tab === 'tenants' ? 'active' : ''} onClick={() => { setTab('tenants'); closeForm() }}>Tenants</button><button className={tab === 'caretakers' ? 'active' : ''} onClick={() => { setTab('caretakers'); closeForm() }}>Caretakers</button></div>}

    {tab === 'tenants' && <>
      <section className="toolbar-band"><div><span className="eyebrow">Occupancy</span><h2>{workspace.tenants.filter((tenant) => tenant.status !== 'vacated').length} active tenants</h2></div><div className="row-actions">
        {tenantImportAllowed && <button className="secondary-button" onClick={() => { setImportOpen((open) => !open); setFormOpen(false); setImportError(''); setImportMessage(''); setImportResults([]) }} disabled={locked || workspace.properties.length === 0}><Upload size={17} /> Import tenants (CSV)</button>}
        <button className="primary-button" onClick={() => startTenant()} disabled={locked || workspace.properties.length === 0}><Plus size={17} /> Register tenant</button>
      </div></section>
      {importOpen && <section className="panel form-panel">
        <SectionHeading title="Import tenants from CSV" description="Fill the template, then import up to 100 tenants at once. Each row is validated independently." action={<button className="icon-button" title="Close import" onClick={() => setImportOpen(false)}><X size={18} /></button>} />
        <p className="muted">Rows need a property, unit, first and last name, username, ID number, phone, email, lease end date and monthly rent. Enter lease end dates as YYYY-MM-DD. Use the template IDs to avoid ambiguous property or unit names. Tenants must be assigned to vacant units; an invitation to set a password is sent for each added tenant.</p>
        {importError && <p className="form-error" role="alert">{importError}</p>}
        {importMessage && <p className="form-context" role="status">{importMessage}</p>}
        <form className="tenant-import-form" onSubmit={(event) => void submitTenantImport(event)}>
          <div className="row-actions">
            <button type="button" className="secondary-button" onClick={downloadTenantTemplate}><Download size={16} /> Download CSV template</button>
            <label className="tenant-import-file"><span>Choose tenant CSV</span><input aria-label="Tenant CSV file" type="file" accept=".csv,text/csv" onChange={(event) => { setImportFile(event.target.files?.[0] || null); setImportError(''); setImportResults([]); setImportMessage('') }} /></label>
            <button className="primary-button" type="submit" disabled={locked || importing || !importFile}><Upload size={16} /> {importing ? 'Importing tenants…' : 'Import tenants'}</button>
          </div>
        </form>
        {importResults.length > 0 && <div className="tenant-import-report" aria-live="polite">
          <h3>Import report</h3>
          <ul>{importResults.map((result) => <li className={result.status === 'failed' ? 'failed' : 'imported'} key={`${result.rowNumber}-${result.status}`}>
            <span>Row {result.rowNumber}{result.tenantName ? ` · ${result.tenantName}` : ''}: {result.message}</span>
            {result.invitationUrl && <a href={result.invitationUrl} target="_blank" rel="noreferrer">Open password setup link</a>}
          </li>)}</ul>
        </div>}
      </section>}
      {formOpen && <section className="panel form-panel"><SectionHeading title={editingTenant ? 'Edit tenant and lease' : 'Register tenant'} action={<button type="button" className="icon-button" title="Close" onClick={closeForm}><X size={18} /></button>} />
        {tenantFormError && <p className="form-error" role="alert">{tenantFormError}</p>}
        <div className="form-grid four-columns">
          <label><span>Property</span><select value={tenantForm.propertyId} onChange={(event) => setTenantForm({ ...tenantForm, propertyId: event.target.value, unitId: '', monthlyRent: '' })}><option value="">Select property</option>{workspace.properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
          <label><span>Unit</span><select value={tenantForm.unitId} onChange={(event) => { const unit = availableUnits.find((item) => item.id === event.target.value); setTenantForm({ ...tenantForm, unitId: event.target.value, monthlyRent: unit ? String(unit.monthlyRent) : '', depositAmount: unit ? String(unit.monthlyRent) : tenantForm.depositAmount }) }}><option value="">Select unit</option>{availableUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} · {currency.format(unit.monthlyRent)}</option>)}</select></label>
          <label><span>First name</span><input value={tenantForm.firstName} onChange={(event) => setTenantForm({ ...tenantForm, firstName: event.target.value, fullName: `${event.target.value} ${tenantForm.lastName}`.trim() })} /></label>
          <label><span>Last name</span><input value={tenantForm.lastName} onChange={(event) => setTenantForm({ ...tenantForm, lastName: event.target.value, fullName: `${tenantForm.firstName} ${event.target.value}`.trim() })} /></label>
          <label><span>Username</span><input autoComplete="username" value={tenantForm.username} onChange={(event) => setTenantForm({ ...tenantForm, username: event.target.value })} /></label>
          <label><span>ID number</span><input value={tenantForm.idNumber} onChange={(event) => setTenantForm({ ...tenantForm, idNumber: event.target.value })} /></label>
          <label><span>Phone</span><input value={tenantForm.phone} onChange={(event) => setTenantForm({ ...tenantForm, phone: event.target.value })} /></label>
          <label><span>Email</span><input type="email" value={tenantForm.email} onChange={(event) => setTenantForm({ ...tenantForm, email: event.target.value })} /></label>
          {!tenantInvitationMode && <label><span>{editingTenant ? 'New password (optional)' : 'Temporary password'}</span><input type="password" minLength={editingTenant ? undefined : 8} value={tenantForm.password} onChange={(event) => setTenantForm({ ...tenantForm, password: event.target.value })} /></label>}
          <label><span>Monthly rent</span><input type="number" min="1" value={tenantForm.monthlyRent} onChange={(event) => setTenantForm({ ...tenantForm, monthlyRent: event.target.value })} /></label>
          <label><span>Deposit held</span><input type="number" min="0" value={tenantForm.depositAmount} onChange={(event) => setTenantForm({ ...tenantForm, depositAmount: event.target.value })} /></label>
          <label><span>Rent due day</span><input type="number" min="1" max="28" value={tenantForm.rentDueDate} onChange={(event) => setTenantForm({ ...tenantForm, rentDueDate: event.target.value })} /></label>
          <label><span>Lease start</span><input type="date" value={tenantForm.leaseStart} onChange={(event) => setTenantForm({ ...tenantForm, leaseStart: event.target.value })} /></label>
          <label><span>Lease end</span><input type="date" min={tenantForm.leaseStart} required value={tenantForm.leaseEnd} onChange={(event) => { setTenantForm({ ...tenantForm, leaseEnd: event.target.value }); setTenantFormError('') }} /></label>
          <label className="span-two"><span>Lease document URL (optional)</span><input type="url" placeholder="https://..." value={tenantForm.leaseDocumentUrl} onChange={(event) => setTenantForm({ ...tenantForm, leaseDocumentUrl: event.target.value })} /></label>
        </div><div className="form-actions"><button className="primary-button" onClick={() => void submitTenant()}><Save size={17} /> Save tenant</button></div>
      </section>}
      <section className="panel"><SectionHeading title="Tenant register" description="OCR is only a screening aid; open each ID image and verify it before approval." action={<button className="secondary-button" onClick={() => window.print()}><Printer size={16} /> Print register</button>} />
        {identityReviewError && <p className="form-error" role="alert">{identityReviewError}</p>}
        <div className="table-toolbar"><label className="search-field"><Search size={16} /><input placeholder="Search tenants by name, phone or email" value={tenantSearch} onChange={(event) => setTenantSearch(event.target.value)} /></label><select value={tenantFilter} onChange={(event) => setTenantFilter(event.target.value as typeof tenantFilter)}><option value="all">All tenants</option><option value="arrears">With arrears</option><option value="current">Current accounts</option><option value="vacated">Vacated</option></select><span className="muted">{visibleTenants.length} shown</span></div>
        {workspace.tenants.length === 0 ? <EmptyState><Users size={28} /><strong>No tenants registered</strong></EmptyState> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Tenant</th><th>Property / unit</th><th>Lease</th><th>Balances</th><th>Deposit</th><th>ID card review</th><th>Status</th><th aria-label="Actions" /></tr></thead><tbody>{visibleTenants.map((tenant) => {
          const unit = workspace.properties.find((property) => property.id === tenant.propertyId)?.units.find((item) => item.id === tenant.unitId)
          const identityDocument = tenant.documents?.find((document) =>
            document.id === tenant.identityVerificationDocumentId && document.category === 'tenant-id'
          )
          const identityStatus = tenant.identityVerificationStatus
          const ocrMessage = identityDocument?.ocrStatus === 'likely_id'
            ? 'OCR found ID-like text'
            : identityDocument?.ocrStatus === 'not_scanned'
              ? 'PDF: manual check'
              : identityDocument ? 'Manual check needed' : 'No ID uploaded'
          return <tr key={tenant.id}>
            <td><strong>{tenant.fullName}</strong><small>{tenant.phone}<br />{tenant.email}</small></td>
            <td>{propertyName(workspace.properties, tenant.propertyId)}<small>{unit?.name || '-'}</small></td>
            <td>{shortDate(tenant.leaseStart)}<small>{tenant.leaseEnd ? `Recorded end ${shortDate(tenant.leaseEnd)} · Monthly renewal` : 'Monthly renewal · Open-ended'}</small></td>
            <td>Rent {currency.format(tenant.balance)}<small>Agreement {currency.format(tenant.agreementFeeBalance || 0)} · Water {currency.format(tenant.waterBalance)} · Garbage {currency.format(tenant.garbageBalance)}</small></td>
            <td>{currency.format(tenant.depositBalance)}</td>
            <td>
              <span className={`status-badge ${identityStatus === 'approved' ? 'active' : identityStatus === 'rejected' ? 'danger' : identityStatus === 'pending_review' ? 'pending' : 'vacated'}`}>
                {identityStatus ? identityStatus.replace('_', ' ') : 'not submitted'}
              </span>
              <small>{ocrMessage}{identityDocument?.ocrConfidence !== undefined ? ` · ${identityDocument.ocrConfidence}% OCR confidence` : ''}</small>
              {identityDocument && <div className="row-actions">
                <button className="icon-button" title="Download ID card for review" aria-label={`Download ID image for ${tenant.fullName}`} onClick={() => void downloadTenantIdentity(tenant)}><Download size={16} /></button>
                {identityStatus === 'pending_review' && <>
                  <button className="icon-button" title="Approve tenant ID" aria-label={`Approve ID for ${tenant.fullName}`} disabled={locked} onClick={() => void reviewTenantIdentity(tenant, 'approved')}><CheckCircle2 size={16} /></button>
                  <button className="icon-button danger" title="Reject and request a clearer ID" aria-label={`Request a new ID from ${tenant.fullName}`} disabled={locked} onClick={() => void reviewTenantIdentity(tenant, 'rejected')}><XCircle size={16} /></button>
                </>}
              </div>}
            </td>
            <td><span className={`status-badge ${tenant.status}`}>{tenant.status}</span><small>{tenant.accountActive === false ? 'Account inactive' : 'Account active'}</small></td>
            <td><div className="row-actions"><button className="icon-button" title="Edit tenant or transfer property" onClick={() => startTenant(tenant)} disabled={locked || tenant.status === 'vacated'}><Edit3 size={16} /></button><button className="icon-button" title={tenant.accountActive === false ? 'Activate tenant account' : 'Deactivate tenant account'} disabled={locked || tenant.status === 'vacated'} onClick={() => void onAction(`/tenants/${tenant.id}/account`, { active: tenant.accountActive === false })}>{tenant.accountActive === false ? <Users size={16} /> : <UserMinus size={16} />}</button><button className="icon-button danger" title="Move tenant out" disabled={locked || tenant.status === 'vacated'} onClick={() => { if (window.confirm(`Complete move-out for ${tenant.fullName}?`)) void onAction(`/tenants/${tenant.id}/vacate`, { depositRefund: 0 }) }}><UserMinus size={16} /></button></div></td>
          </tr>
        })}</tbody></table></div>}
      </section>
    </>}

    {tab === 'caretakers' && <>
      <section className="toolbar-band"><div><span className="eyebrow">Field team</span><h2>{workspace.caretakers.length} caretaker accounts</h2></div><button className="primary-button" onClick={() => startCaretaker()} disabled={locked}><Plus size={17} /> Add caretaker</button></section>
      {formOpen && <section className="panel form-panel"><SectionHeading title={editingCaretaker ? 'Edit caretaker' : 'Create caretaker account'} action={<button className="icon-button" title="Close" onClick={closeForm}><X size={18} /></button>} />{caretakerFormError && <p className="form-error">{caretakerFormError}</p>}<div className="form-grid three-columns">
        {!editingCaretaker && <><label><span>First name</span><input autoComplete="given-name" value={caretakerForm.firstName} onChange={(event) => setCaretakerForm({ ...caretakerForm, firstName: event.target.value })} required /></label><label><span>Last name</span><input autoComplete="family-name" value={caretakerForm.lastName} onChange={(event) => setCaretakerForm({ ...caretakerForm, lastName: event.target.value })} required /></label><label><span>Username</span><input autoComplete="username" minLength={3} pattern="^[A-Za-z0-9._-]+$" value={caretakerForm.username} onChange={(event) => setCaretakerForm({ ...caretakerForm, username: event.target.value })} required /></label></>}
        <label><span>Phone</span><input autoComplete="tel" value={caretakerForm.phone} onChange={(event) => setCaretakerForm({ ...caretakerForm, phone: event.target.value })} required /></label>
        <label><span>Email</span><input type="email" autoComplete="email" value={caretakerForm.email} onChange={(event) => setCaretakerForm({ ...caretakerForm, email: event.target.value })} required /></label>
        {editingCaretaker && <label><span>New password (optional)</span><div className="input-with-icon"><KeyRound size={16} /><input type="password" value={caretakerForm.password} onChange={(event) => setCaretakerForm({ ...caretakerForm, password: event.target.value })} /></div></label>}
      </div><div className="form-actions"><button className="primary-button" onClick={() => void submitCaretaker()} disabled={locked}><Save size={17} /> Save caretaker</button></div></section>}
      <section className="panel"><SectionHeading title="Caretaker directory" /><div className="table-wrap"><table className="data-table"><thead><tr><th>Name</th><th>Contact</th><th>Properties</th><th aria-label="Actions" /></tr></thead><tbody>{workspace.caretakers.map((caretaker) => {
        const assignedPropertyIds = (caretaker.propertyIds || [caretaker.propertyId]).filter(Boolean) as string[]
        return <tr key={caretaker.id}><td><strong>{caretaker.fullName}</strong></td><td>{caretaker.phone}<small>{caretaker.email}</small></td><td>{assignedPropertyIds.map((id) => propertyName(workspace.properties, id)).join(', ') || <span className="status-badge pending">Unassigned</span>}</td><td><div className="row-actions"><button className="icon-button assign-action" title={assignedPropertyIds.length ? 'Manage property assignments' : 'Assign to a property'} onClick={() => startAssignment(caretaker)} disabled={locked || workspace.properties.length === 0}><Building2 size={16} /></button>{assignedPropertyIds.length > 0 && <button className="icon-button transfer-action" title="Transfer or swap property" onClick={() => startTransfer(caretaker)} disabled={locked || workspace.properties.length < 2}><ArrowLeftRight size={16} /></button>}<button className="icon-button edit-action" title="Edit caretaker" onClick={() => startCaretaker(caretaker)} disabled={locked}><Edit3 size={16} /></button><button className="icon-button danger" title="Delete caretaker" disabled={locked} onClick={() => { if (window.confirm(`Delete ${caretaker.fullName}?`)) void onAction(`/caretakers/${caretaker.id}`, {}, 'DELETE') }}><Trash2 size={16} /></button></div></td></tr>
      })}</tbody></table></div></section>

      {pendingCaretaker && <div className="modal-backdrop"><section className="decision-dialog" role="dialog" aria-modal="true" aria-labelledby="assignment-question-title">
        <div className="dialog-icon"><Building2 size={22} /></div>
        <div><span className="eyebrow">Caretaker created</span><h2 id="assignment-question-title">Assign {pendingCaretaker.fullName} to a property?</h2><p>You can assign one or more available properties now, or leave this caretaker unassigned and do it later.</p></div>
        <div className="dialog-actions"><button className="secondary-button" onClick={() => setPendingAssignmentEmail('')}>No, not now</button><button className="primary-button" onClick={() => startAssignment(pendingCaretaker)}>Yes, assign property</button></div>
      </section></div>}

      {assignmentCaretaker && <div className="modal-backdrop"><section className="assignment-dialog" role="dialog" aria-modal="true" aria-labelledby="assignment-dialog-title">
        <SectionHeading title={`Assign ${assignmentCaretaker.fullName}`} description="Select one or more available properties." action={<button className="icon-button" title="Close" onClick={closeAssignment}><X size={18} /></button>} />
        {assignmentError && <p className="form-error">{assignmentError}</p>}
        {assignableProperties.length === 0 ? <div className="assignment-empty"><Building2 size={26} /><strong>No properties available</strong><span>Add a property or remove an existing assignment first.</span></div> : <div className="assignment-list">{assignableProperties.map((property) => <label className="assignment-option" key={property.id}><input type="checkbox" checked={assignmentPropertyIds.includes(property.id)} onChange={() => setAssignmentPropertyIds((current) => current.includes(property.id) ? current.filter((id) => id !== property.id) : [...current, property.id])} /><span><strong>{property.name}</strong><small>{property.location}</small></span></label>)}</div>}
        <div className="assignment-summary">{assignmentPropertyIds.length} {assignmentPropertyIds.length === 1 ? 'property' : 'properties'} selected</div>
        <div className="dialog-actions"><button className="secondary-button" onClick={closeAssignment}>Cancel</button><button className="primary-button" onClick={() => void saveAssignment()} disabled={assignmentPropertyIds.length === 0}><Save size={17} /> Save assignment</button></div>
      </section></div>}

      {transferCaretaker && <div className="modal-backdrop"><section className="assignment-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-dialog-title">
        <SectionHeading title={`Transfer ${transferCaretaker.fullName}`} description="Move to an unassigned property or swap with another caretaker." action={<button className="icon-button" title="Close" onClick={closeTransfer}><X size={18} /></button>} />
        {transferError && <p className="form-error">{transferError}</p>}
        <div className="transfer-fields">
          <label><span>Current property</span><select value={transferSourcePropertyId} onChange={(event) => { setTransferSourcePropertyId(event.target.value); setTransferTargetPropertyId(''); setTransferError('') }}><option value="">Select current property</option>{transferSourceProperties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
          <div className="transfer-arrow" aria-hidden="true"><ArrowLeftRight size={19} /></div>
          <label><span>Destination property</span><select value={transferTargetPropertyId} onChange={(event) => { setTransferTargetPropertyId(event.target.value); setTransferError('') }}><option value="">Select destination</option>{transferTargetProperties.map((property) => { const assignedCaretaker = workspace.caretakers.find((caretaker) => caretaker.id === property.caretakerId); return <option key={property.id} value={property.id}>{property.name} - {assignedCaretaker?.fullName || 'Unassigned'}</option> })}</select></label>
        </div>
        {transferSourceProperty && transferTargetProperty && <div className={`transfer-preview ${transferTargetCaretaker ? 'swap' : 'move'}`}><ArrowLeftRight size={18} /><span>{transferTargetCaretaker ? `${transferCaretaker.fullName} moves to ${transferTargetProperty.name}, while ${transferTargetCaretaker.fullName} moves to ${transferSourceProperty.name}.` : `${transferCaretaker.fullName} moves to ${transferTargetProperty.name}, and ${transferSourceProperty.name} becomes unassigned.`}</span></div>}
        {transferTargetProperties.length === 0 && <div className="assignment-empty"><ArrowLeftRight size={26} /><strong>No transfer destination available</strong><span>Add another property or change an existing assignment first.</span></div>}
        <div className="dialog-actions"><button className="secondary-button" onClick={closeTransfer}>Cancel</button><button className="primary-button" onClick={() => void saveTransfer()} disabled={!transferSourcePropertyId || !transferTargetPropertyId}><ArrowLeftRight size={17} /> {transferTargetCaretaker ? 'Confirm swap' : 'Confirm transfer'}</button></div>
      </section></div>}
    </>}
  </div>
}
