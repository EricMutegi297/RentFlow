import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import badge from './assets/rentflow-badge.svg'

type UserRole = 'landlord' | 'caretaker' | 'tenant'

type Access = {
  status: 'trial' | 'active' | 'expired'
  locked: boolean
  daysLeft: number
  prompt: string
}

type CurrentUser = {
  id: string
  name: string
  role: UserRole
  propertyId?: string
}

type Landlord = {
  id: string
  name: string
  email: string
  plan: string
  access: Access
}

type PropertyUnit = {
  id: string
  name: string
  occupied: boolean
  monthlyRent: number
  waterRate: number
}

type Property = {
  id: string
  name: string
  location: string
  caretakerId?: string
  units: PropertyUnit[]
}

type Tenant = {
  id: string
  propertyId: string
  unitId: string
  fullName: string
  phone: string
  email: string
  monthlyRent: number
  balance: number
  waterBalance: number
  rentDueDate: string
}

type Caretaker = {
  id: string
  fullName: string
  propertyId?: string
  propertyIds?: string[]
  phone: string
  email: string
}

type Workspace = {
  currentUser: CurrentUser
  landlord: Landlord
  access: Access
  summary: {
    properties: number
    units: number
    occupiedUnits: number
    occupancyRate: number
    tenants: number
    caretakers: number
    totalIncome: number
    monthlyCollection: number
    arrears: number
    waterOutstanding: number
    openMaintenance: number
  }
  properties: Property[]
  tenants: Tenant[]
  caretakers: Caretaker[]
  payments: Array<{ id: string; amount: number; category: 'rent' | 'water'; receiptNumber: string }>
  waterBills: Array<{ id: string; amount: number; month: string; status: string }>
  maintenanceIssues: Array<{ id: string; title: string; status: string }>
  notices: Array<{ id: string; title: string; message: string }>
  plans: string[]
}

type Session = {
  role: UserRole
  id: string
}

type PropertyFormState = { name: string; location: string; units: string }
type UnitFormState = { propertyId: string; name: string; monthlyRent: string; waterRate: string }
type AssignCaretakerFormState = { propertyId: string; caretakerId: string }
type CaretakerFormState = { propertyId: string; fullName: string; phone: string; email: string; password: string }
type TenantFormState = {
  propertyId: string
  unitId: string
  fullName: string
  idNumber: string
  phone: string
  email: string
  password: string
  rentDueDate: string
  leaseStart: string
  leaseEnd: string
  monthlyRent: string
}
type PaymentFormState = { tenantId: string; amount: string; category: string; method: string; reference: string }
type WaterBillFormState = { tenantId: string; amount: string; month: string }
type MaintenanceFormState = { propertyId: string; title: string; status: string }
type NoticeFormState = { propertyId: string; title: string; message: string }
type LandlordView = 'home' | 'properties' | 'caretakers' | 'operations'

const API_BASE = 'http://localhost:5100/api'
const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0,
})

const sidebarItemsByRole: Record<UserRole, string[]> = {
  landlord: ['Portfolio', 'Properties', 'Team', 'Notices'],
  caretaker: ['Overview', 'Tenants', 'Collections', 'Notices'],
  tenant: ['Overview', 'Rent', 'Water', 'Notices'],
}

function formatRole(role: UserRole) {
  return role.charAt(0).toUpperCase() + role.slice(1)
}

function getSessionPath(session: Session) {
  if (session.role === 'caretaker') return `/caretakers/${session.id}/workspace`
  if (session.role === 'tenant') return `/tenants/${session.id}/workspace`
  return `/landlords/${session.id}/workspace`
}

function redirectTo(role: UserRole | 'auth') {
  window.location.hash = role === 'auth' ? '#/auth' : `#/${role}`
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

type DashboardNavItem = {
  label: string
  active?: boolean
  onClick?: () => void
}

function DashboardShell({ workspace, section, navItems, children }: { workspace: Workspace; section: string; navItems?: DashboardNavItem[]; children: React.ReactNode }) {
  const items: DashboardNavItem[] = navItems ?? [
    { label: section, active: true },
    ...sidebarItemsByRole[workspace.currentUser.role].slice(1).map((item) => ({ label: item })),
  ]

  return (
    <div className="dashboard-shell">
      <aside className="sidebar-card">
        <span className="eyebrow">Workspace</span>
        <h3>{formatRole(workspace.currentUser.role)}</h3>
        <p>{workspace.currentUser.name}</p>
        <div className="sidebar-links">
          {items.map((item) => (
            item.onClick ? (
              <button
                key={`${section}-${item.label}`}
                type="button"
                className={`sidebar-link ${item.active ? 'active-link' : ''}`}
                onClick={item.onClick}
              >
                {item.label}
              </button>
            ) : (
              <div key={`${section}-${item.label}`} className={`sidebar-link ${item.active ? 'active-link' : ''}`}>
                {item.label}
              </div>
            )
          ))}
        </div>
      </aside>
      <div className="dashboard-main">{children}</div>
    </div>
  )
}

function DashboardHeader({ workspace, loading, onRefresh, onLogout, children }: {
  workspace: Workspace
  loading: boolean
  onRefresh: () => void
  onLogout: () => void
  children?: React.ReactNode
}) {
  return (
    <section className="card wide-card">
      <div className="card-heading">
        <div>
          <h2>Welcome back, {workspace.currentUser.name}</h2>
          <p>
            {formatRole(workspace.currentUser.role)} workspace • Owner: <strong>{workspace.landlord.name}</strong> • Plan: <strong>{workspace.landlord.plan}</strong>
          </p>
        </div>
        <div className="header-actions">
          <button className="ghost-button" onClick={onRefresh} disabled={loading}>Refresh</button>
          <button className="ghost-button" onClick={onLogout}>Logout</button>
        </div>
      </div>
      {children}
    </section>
  )
}

function AuthScreen({ mode, setMode, authForm, setAuthForm, loading, submitAuth }: {
  mode: 'signup' | 'login'
  setMode: (mode: 'signup' | 'login') => void
  authForm: { name: string; email: string; password: string }
  setAuthForm: (value: { name: string; email: string; password: string }) => void
  loading: boolean
  submitAuth: (event: React.FormEvent<HTMLFormElement>) => Promise<void>
}) {
  return (
    <main className="content-grid auth-landing">
      <section className="card auth-card">
        <div className="auth-logo-wrap">
          <img src={badge} alt="RentFlow logo" className="brand-mark" />
          <span className="eyebrow">RentFlow</span>
        </div>

        <div className="card-heading">
          <div>
            <h2>{mode === 'signup' ? 'Create account' : 'Login'}</h2>
            <p>
              {mode === 'signup'
                ? 'Set up your RentFlow workspace here.'
                : 'Enter your email and password to continue.'}
            </p>
          </div>
        </div>

        <form className="form-grid" onSubmit={(event) => void submitAuth(event)}>
          {mode === 'signup' && (
            <label>
              <span>Full name</span>
              <input value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} />
            </label>
          )}

          <label>
            <span>Email</span>
            <input type="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} />
          </label>

          <label>
            <span>Password</span>
            <input type="password" value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} />
          </label>

          <button type="submit" className="primary-button" disabled={loading}>
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create account' : 'Login'}
          </button>

          <button
            type="button"
            className="ghost-button auth-secondary-action"
            onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}
          >
            {mode === 'signup' ? 'Already have an account? Login here' : 'New to RentFlow? Create an account'}
          </button>
        </form>
      </section>
    </main>
  )
}

function LandlordDashboard({
  workspace,
  loading,
  locked,
  propertyOptions,
  availableUnits,
  propertyForm,
  setPropertyForm,
  unitForm,
  setUnitForm,
  caretakerForm,
  setCaretakerForm,
  tenantForm,
  setTenantForm,
  noticeForm,
  setNoticeForm,
  onSubmit,
  onRefresh,
  onLogout,
}: {
  workspace: Workspace
  loading: boolean
  locked: boolean
  propertyOptions: Property[]
  availableUnits: PropertyUnit[]
  propertyForm: PropertyFormState
  setPropertyForm: React.Dispatch<React.SetStateAction<PropertyFormState>>
  unitForm: UnitFormState
  setUnitForm: React.Dispatch<React.SetStateAction<UnitFormState>>
  caretakerForm: CaretakerFormState
  setCaretakerForm: React.Dispatch<React.SetStateAction<CaretakerFormState>>
  tenantForm: TenantFormState
  setTenantForm: React.Dispatch<React.SetStateAction<TenantFormState>>
  noticeForm: NoticeFormState
  setNoticeForm: React.Dispatch<React.SetStateAction<NoticeFormState>>
  onSubmit: (path: string, body: Record<string, unknown>, onSuccess?: () => void, method?: 'POST' | 'PUT' | 'DELETE') => Promise<void>
  onRefresh: () => void
  onLogout: () => void
}) {
  const [activeView, setActiveView] = useState<LandlordView>('home')
  const [editingCaretakerId, setEditingCaretakerId] = useState<string | null>(null)
  const [showAddPropertyForm, setShowAddPropertyForm] = useState(false)
  const [showAddCaretakerForm, setShowAddCaretakerForm] = useState(false)
  const [showAssignCaretakerForm, setShowAssignCaretakerForm] = useState(false)
  const [assignCaretakerForm, setAssignCaretakerForm] = useState<AssignCaretakerFormState>({ propertyId: '', caretakerId: '' })

  const getCaretakerPropertyNames = (caretaker: Caretaker) => {
    const assignedIds = caretaker.propertyIds?.length ? caretaker.propertyIds : caretaker.propertyId ? [caretaker.propertyId] : []
    const names = workspace.properties
      .filter((property) => assignedIds.includes(property.id))
      .map((property) => property.name)

    return names.length > 0 ? names.join(', ') : 'Unassigned property'
  }

  const getAssignedCaretakerName = (property: Property) => {
    const exactAssigned = workspace.caretakers.find((caretaker) => caretaker.id === property.caretakerId)
    if (exactAssigned) return exactAssigned.fullName

    const fallbackAssigned = workspace.caretakers.find(
      (caretaker) => caretaker.propertyIds?.includes(property.id) || caretaker.propertyId === property.id,
    )

    return fallbackAssigned?.fullName || 'Unassigned'
  }

  const startCaretakerEdit = (caretaker: Caretaker) => {
    setActiveView('caretakers')
    setShowAddCaretakerForm(true)
    setEditingCaretakerId(caretaker.id)
    setCaretakerForm({
      propertyId: caretaker.propertyIds?.[0] ?? caretaker.propertyId ?? '',
      fullName: caretaker.fullName,
      phone: caretaker.phone,
      email: caretaker.email,
      password: '',
    })
  }

  const resetCaretakerForm = () => {
    setEditingCaretakerId(null)
    setShowAddCaretakerForm(false)
    setCaretakerForm({
      propertyId: propertyOptions[0]?.id ?? '',
      fullName: 'Peter Maina',
      phone: '0700112233',
      email: 'caretaker@example.com',
      password: 'caretaker123',
    })
  }

  const submitCaretakerForm = () => {
    const path = editingCaretakerId ? `/caretakers/${editingCaretakerId}` : '/caretakers'
    const method = editingCaretakerId ? 'PUT' : 'POST'
    void onSubmit(path, caretakerForm, () => {
      resetCaretakerForm()
      setActiveView('caretakers')
    }, method)
  }

  const resetAssignCaretakerForm = () => {
    setShowAssignCaretakerForm(false)
    setAssignCaretakerForm({ propertyId: '', caretakerId: '' })
  }

  const openAssignCaretakerForm = (property: Property) => {
    setShowAddPropertyForm(false)
    setShowAssignCaretakerForm(true)
    setAssignCaretakerForm({
      propertyId: property.id,
      caretakerId: property.caretakerId ?? workspace.caretakers[0]?.id ?? '',
    })
  }

  const submitAssignCaretaker = () => {
    if (!assignCaretakerForm.propertyId || !assignCaretakerForm.caretakerId) {
      return
    }

    void onSubmit(`/properties/${assignCaretakerForm.propertyId}/assign-caretaker`, { caretakerId: assignCaretakerForm.caretakerId }, () => {
      resetAssignCaretakerForm()
      setActiveView('properties')
    })
  }

  const deleteCaretaker = (caretakerId: string) => {
    void onSubmit(`/caretakers/${caretakerId}`, {}, () => {
      if (editingCaretakerId === caretakerId) {
        resetCaretakerForm()
      }
    }, 'DELETE')
  }

  const landlordNavItems: DashboardNavItem[] = [
    { label: 'Home', active: activeView === 'home', onClick: () => { setActiveView('home'); setShowAddPropertyForm(false); setShowAddCaretakerForm(false); setShowAssignCaretakerForm(false) } },
    { label: 'Properties', active: activeView === 'properties', onClick: () => { setActiveView('properties'); setShowAddPropertyForm(false); setShowAddCaretakerForm(false); setShowAssignCaretakerForm(false) } },
    { label: 'Caretakers', active: activeView === 'caretakers', onClick: () => { setActiveView('caretakers'); setShowAddPropertyForm(false); setShowAddCaretakerForm(false); setShowAssignCaretakerForm(false) } },
    { label: 'Operations', active: activeView === 'operations', onClick: () => { setActiveView('operations'); setShowAddPropertyForm(false); setShowAddCaretakerForm(false); setShowAssignCaretakerForm(false) } },
  ]

  return (
    <DashboardShell workspace={workspace} section="Landlord panel" navItems={landlordNavItems}>
      <main className="dashboard-layout">
        {activeView === 'home' && (
          <>
            <DashboardHeader workspace={workspace} loading={loading} onRefresh={onRefresh} onLogout={onLogout}>
              {locked && <div className="locked-banner">Trial ended. Subscribe to unlock landlord actions.</div>}
              <div className="hero-actions action-wrap">
                {workspace.plans.map((plan) => (
                  <button key={plan} className="primary-button compact" onClick={() => void onSubmit('/subscribe', { plan })} disabled={loading}>
                    Activate {plan}
                  </button>
                ))}
              </div>
            </DashboardHeader>

            <section className="card portfolio-hero wide-card">
              <div>
                <span className="section-kicker">Portfolio overview</span>
                <h3>Run your rental business from one clean dashboard.</h3>
                <p>{workspace.access.prompt}</p>
              </div>
              <div className="hero-mini-stats">
                <div className="mini-stat">
                  <strong>{workspace.summary.properties}</strong>
                  <span>Properties</span>
                </div>
                <div className="mini-stat">
                  <strong>{workspace.summary.tenants}</strong>
                  <span>Tenants</span>
                </div>
                <div className="mini-stat">
                  <strong>{workspace.summary.caretakers}</strong>
                  <span>Caretakers</span>
                </div>
              </div>
            </section>

            <section className="stats-grid stats-grid-wide">
              <MetricCard label="Properties" value={workspace.summary.properties} />
              <MetricCard label="Units" value={workspace.summary.units} />
              <MetricCard label="Occupancy" value={`${workspace.summary.occupancyRate}%`} />
              <MetricCard label="Arrears" value={currency.format(workspace.summary.arrears)} />
              <MetricCard label="Water due" value={currency.format(workspace.summary.waterOutstanding)} />
            </section>
          </>
        )}

        {activeView === 'properties' && (
          <section className="content-grid">
            {!showAddPropertyForm && !showAssignCaretakerForm && (
              <div className="card wide-card table-card">
                <div className="card-heading">
                  <div>
                    <h2>Available properties</h2>
                    <p>Showing properties for the current landlord only.</p>
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => setShowAddPropertyForm(true)}
                    disabled={locked || loading}
                  >
                    Add New
                  </button>
                </div>

                {workspace.properties.length === 0 ? (
                  <p className="muted-copy">No properties added yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Property</th>
                          <th>Location</th>
                          <th>Total units</th>
                          <th>Occupied</th>
                          <th>Caretaker</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workspace.properties.map((property) => (
                          <tr key={property.id}>
                            <td>{property.name}</td>
                            <td>{property.location}</td>
                            <td>{property.units.length}</td>
                            <td>{property.units.filter((unit) => unit.occupied).length}</td>
                            <td>{getAssignedCaretakerName(property)}</td>
                            <td>
                              <button
                                type="button"
                                className="ghost-button"
                                onClick={() => openAssignCaretakerForm(property)}
                                disabled={locked || loading || workspace.caretakers.length === 0}
                              >
                                {property.caretakerId ? 'Reassign caretaker' : 'Assign caretaker'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {workspace.caretakers.length === 0 && (
                  <p className="muted-copy">Create a caretaker first before assigning one to a property.</p>
                )}
              </div>
            )}

            {showAddPropertyForm && (
              <form className="card form-grid wide-card" onSubmit={(event) => {
                event.preventDefault()
                void onSubmit('/properties', propertyForm, () => {
                  setPropertyForm({ name: '', location: '', units: '' })
                  setShowAddPropertyForm(false)
                  setActiveView('properties')
                })
              }}>
                <div className="card-heading">
                  <h2>Add new property</h2>
                  <button type="button" className="ghost-button" onClick={() => setShowAddPropertyForm(false)}>Back to list</button>
                </div>
                <label><span>Name</span><input value={propertyForm.name} onChange={(event) => setPropertyForm({ ...propertyForm, name: event.target.value })} disabled={locked} /></label>
                <label><span>Location</span><input value={propertyForm.location} onChange={(event) => setPropertyForm({ ...propertyForm, location: event.target.value })} disabled={locked} /></label>
                <label><span>Units format</span><input value={propertyForm.units} onChange={(event) => setPropertyForm({ ...propertyForm, units: event.target.value })} placeholder="A1:25000:500, A2:26000:550" disabled={locked} /></label>
                <button className="primary-button" disabled={loading || locked}>Save property</button>
              </form>
            )}

            {showAssignCaretakerForm && (
              <form className="card form-grid wide-card" onSubmit={(event) => { event.preventDefault(); submitAssignCaretaker() }}>
                <div className="card-heading">
                  <h2>Assign caretaker to property</h2>
                  <button type="button" className="ghost-button" onClick={resetAssignCaretakerForm}>Back to list</button>
                </div>
                <label>
                  <span>Property</span>
                  <select value={assignCaretakerForm.propertyId} onChange={(event) => setAssignCaretakerForm({ ...assignCaretakerForm, propertyId: event.target.value })} disabled>
                    {workspace.properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
                  </select>
                </label>
                <label>
                  <span>Caretaker</span>
                  <select value={assignCaretakerForm.caretakerId} onChange={(event) => setAssignCaretakerForm({ ...assignCaretakerForm, caretakerId: event.target.value })} disabled={locked}>
                    <option value="">Select caretaker</option>
                    {workspace.caretakers.map((caretaker) => <option key={caretaker.id} value={caretaker.id}>{caretaker.fullName}</option>)}
                  </select>
                </label>
                <button className="primary-button" disabled={loading || locked || workspace.caretakers.length === 0 || !assignCaretakerForm.caretakerId}>Save assignment</button>
              </form>
            )}
          </section>
        )}

        {activeView === 'caretakers' && (
          <section className="content-grid">
            {!showAddCaretakerForm && (
              <div className="card wide-card table-card">
                <div className="card-heading">
                  <div>
                    <h2>Caretakers</h2>
                    <p>Showing caretakers for the current landlord only.</p>
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      resetCaretakerForm()
                      setShowAddCaretakerForm(true)
                    }}
                    disabled={locked || loading}
                  >
                    Add New
                  </button>
                </div>
                {workspace.caretakers.length === 0 ? (
                  <p className="muted-copy">No caretakers added yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Email</th>
                          <th>Phone</th>
                          <th>Property</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workspace.caretakers.map((caretaker) => (
                          <tr key={caretaker.id}>
                            <td>{caretaker.fullName}</td>
                            <td>{caretaker.email}</td>
                            <td>{caretaker.phone}</td>
                            <td>{getCaretakerPropertyNames(caretaker)}</td>
                            <td>
                              <div className="list-item-actions">
                                <button type="button" className="ghost-button" onClick={() => startCaretakerEdit(caretaker)} disabled={locked || loading}>Update</button>
                                <button type="button" className="ghost-button danger-button" onClick={() => deleteCaretaker(caretaker.id)} disabled={locked || loading}>Delete</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {showAddCaretakerForm && (
              <form className="card form-grid wide-card" onSubmit={(event) => { event.preventDefault(); submitCaretakerForm() }}>
                <div className="card-heading">
                  <h2>{editingCaretakerId ? 'Update caretaker' : 'Add new caretaker'}</h2>
                  <button type="button" className="ghost-button" onClick={resetCaretakerForm}>Back to list</button>
                </div>
              <label>
                <span>Property</span>
                <select value={caretakerForm.propertyId} onChange={(event) => setCaretakerForm({ ...caretakerForm, propertyId: event.target.value })} disabled={locked}>
                  <option value="">Select property</option>
                  {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
                </select>
              </label>
              <label><span>Name</span><input value={caretakerForm.fullName} onChange={(event) => setCaretakerForm({ ...caretakerForm, fullName: event.target.value })} disabled={locked} /></label>
              <label><span>Phone</span><input value={caretakerForm.phone} onChange={(event) => setCaretakerForm({ ...caretakerForm, phone: event.target.value })} disabled={locked} /></label>
              <label><span>Email</span><input value={caretakerForm.email} onChange={(event) => setCaretakerForm({ ...caretakerForm, email: event.target.value })} disabled={locked} /></label>
              <label><span>{editingCaretakerId ? 'New password (optional)' : 'Password'}</span><input value={caretakerForm.password} onChange={(event) => setCaretakerForm({ ...caretakerForm, password: event.target.value })} disabled={locked} /></label>
                <div className="list-item-actions">
                  <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>{editingCaretakerId ? 'Update caretaker' : 'Save caretaker'}</button>
                  {editingCaretakerId && <button type="button" className="ghost-button" onClick={resetCaretakerForm}>Cancel</button>}
                </div>
              </form>
            )}
          </section>
        )}

        {activeView === 'operations' && (
          <section className="forms-grid three-up">
            <form className="card form-grid" onSubmit={(event) => {
              event.preventDefault()
              void onSubmit(`/properties/${unitForm.propertyId}/units`, unitForm, () => setUnitForm({ ...unitForm, name: '', monthlyRent: '', waterRate: '' }))
            }}>
              <h2>Add unit or house</h2>
              <label>
                <span>Property</span>
                <select value={unitForm.propertyId} onChange={(event) => setUnitForm({ ...unitForm, propertyId: event.target.value })} disabled={locked}>
                  <option value="">Select property</option>
                  {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
                </select>
              </label>
              <label><span>Unit name</span><input value={unitForm.name} onChange={(event) => setUnitForm({ ...unitForm, name: event.target.value })} disabled={locked} /></label>
              <label><span>Monthly rent</span><input value={unitForm.monthlyRent} onChange={(event) => setUnitForm({ ...unitForm, monthlyRent: event.target.value })} disabled={locked} /></label>
              <label><span>Water rate</span><input value={unitForm.waterRate} onChange={(event) => setUnitForm({ ...unitForm, waterRate: event.target.value })} disabled={locked} /></label>
              <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>Add unit</button>
            </form>

            <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/tenants', tenantForm) }}>
              <h2>Create tenant</h2>
              <label>
                <span>Property</span>
                <select value={tenantForm.propertyId} onChange={(event) => setTenantForm({ ...tenantForm, propertyId: event.target.value, unitId: '', monthlyRent: '' })} disabled={locked}>
                  <option value="">Select property</option>
                  {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
                </select>
              </label>
              <label>
                <span>Unit</span>
                <select value={tenantForm.unitId} onChange={(event) => {
                  const unit = availableUnits.find((item) => item.id === event.target.value)
                  setTenantForm({ ...tenantForm, unitId: event.target.value, monthlyRent: unit ? String(unit.monthlyRent) : '' })
                }} disabled={locked}>
                  <option value="">Select unit</option>
                  {availableUnits.filter((unit) => !unit.occupied).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}  {currency.format(unit.monthlyRent)}</option>)}
                </select>
              </label>
              <label><span>Name</span><input value={tenantForm.fullName} onChange={(event) => setTenantForm({ ...tenantForm, fullName: event.target.value })} disabled={locked} /></label>
              <label><span>Email</span><input value={tenantForm.email} onChange={(event) => setTenantForm({ ...tenantForm, email: event.target.value })} disabled={locked} /></label>
              <label><span>Password</span><input value={tenantForm.password} onChange={(event) => setTenantForm({ ...tenantForm, password: event.target.value })} disabled={locked} /></label>
              <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>Save tenant</button>
            </form>

            <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/notices', noticeForm) }}>
              <h2>Post notice</h2>
              <label><span>Title</span><input value={noticeForm.title} onChange={(event) => setNoticeForm({ ...noticeForm, title: event.target.value })} disabled={locked} /></label>
              <label><span>Message</span><textarea rows={4} value={noticeForm.message} onChange={(event) => setNoticeForm({ ...noticeForm, message: event.target.value })} disabled={locked} /></label>
              <button className="primary-button" disabled={loading || locked}>Send notice</button>
            </form>

            <div className="card">
              <h2>Recent notices</h2>
              <div className="stack-list">
                {workspace.notices.length === 0 ? <p className="muted-copy">No notices yet.</p> : workspace.notices.slice(0, 4).map((notice) => (
                  <div key={notice.id} className="list-item">
                    <strong>{notice.title}</strong>
                    <small>{notice.message}</small>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </DashboardShell>
  )
}

function CaretakerDashboard({
  workspace,
  loading,
  locked,
  propertyOptions,
  availableUnits,
  tenantForm,
  setTenantForm,
  paymentForm,
  setPaymentForm,
  waterBillForm,
  setWaterBillForm,
  maintenanceForm,
  setMaintenanceForm,
  noticeForm,
  setNoticeForm,
  onSubmit,
  onRefresh,
  onLogout,
}: {
  workspace: Workspace
  loading: boolean
  locked: boolean
  propertyOptions: Property[]
  availableUnits: PropertyUnit[]
  tenantForm: TenantFormState
  setTenantForm: React.Dispatch<React.SetStateAction<TenantFormState>>
  paymentForm: PaymentFormState
  setPaymentForm: React.Dispatch<React.SetStateAction<PaymentFormState>>
  waterBillForm: WaterBillFormState
  setWaterBillForm: React.Dispatch<React.SetStateAction<WaterBillFormState>>
  maintenanceForm: MaintenanceFormState
  setMaintenanceForm: React.Dispatch<React.SetStateAction<MaintenanceFormState>>
  noticeForm: NoticeFormState
  setNoticeForm: React.Dispatch<React.SetStateAction<NoticeFormState>>
  onSubmit: (path: string, body: Record<string, unknown>, onSuccess?: () => void, method?: 'POST' | 'PUT' | 'DELETE') => Promise<void>
  onRefresh: () => void
  onLogout: () => void
}) {
  return (
    <DashboardShell workspace={workspace} section="Caretaker panel">
      <main className="dashboard-layout">
        <DashboardHeader workspace={workspace} loading={loading} onRefresh={onRefresh} onLogout={onLogout}>
          <p className="subtle-note">Caretaker access is limited to the assigned property and its tenants.</p>
        </DashboardHeader>

        <section className="stats-grid stats-grid-wide">
          <MetricCard label="Assigned property" value={workspace.properties[0]?.name || 'None'} />
          <MetricCard label="Tenants" value={workspace.summary.tenants} />
          <MetricCard label="Arrears" value={currency.format(workspace.summary.arrears)} />
          <MetricCard label="Water due" value={currency.format(workspace.summary.waterOutstanding)} />
        </section>

        <section className="forms-grid three-up">
          <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/tenants', tenantForm) }}>
            <h2>Register tenant</h2>
            <label>
              <span>Property</span>
              <select value={tenantForm.propertyId} onChange={(event) => setTenantForm({ ...tenantForm, propertyId: event.target.value, unitId: '', monthlyRent: '' })} disabled={locked}>
                <option value="">Select property</option>
                {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
              </select>
            </label>
            <label>
              <span>Unit</span>
              <select value={tenantForm.unitId} onChange={(event) => {
                const unit = availableUnits.find((item) => item.id === event.target.value)
                setTenantForm({ ...tenantForm, unitId: event.target.value, monthlyRent: unit ? String(unit.monthlyRent) : '' })
              }} disabled={locked}>
                <option value="">Select unit</option>
                {availableUnits.filter((unit) => !unit.occupied).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}  {currency.format(unit.monthlyRent)}</option>)}
              </select>
            </label>
            <label><span>Name</span><input value={tenantForm.fullName} onChange={(event) => setTenantForm({ ...tenantForm, fullName: event.target.value })} disabled={locked} /></label>
            <label><span>Email</span><input value={tenantForm.email} onChange={(event) => setTenantForm({ ...tenantForm, email: event.target.value })} disabled={locked} /></label>
            <label><span>Password</span><input value={tenantForm.password} onChange={(event) => setTenantForm({ ...tenantForm, password: event.target.value })} disabled={locked} /></label>
            <button className="primary-button" disabled={loading || locked}>Register tenant</button>
          </form>

          <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/payments', paymentForm) }}>
            <h2>Update payment</h2>
            <label>
              <span>Tenant</span>
              <select value={paymentForm.tenantId} onChange={(event) => setPaymentForm({ ...paymentForm, tenantId: event.target.value })} disabled={locked}>
                <option value="">Select tenant</option>
                {workspace.tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}
              </select>
            </label>
            <label>
              <span>Type</span>
              <select value={paymentForm.category} onChange={(event) => setPaymentForm({ ...paymentForm, category: event.target.value })} disabled={locked}>
                <option value="rent">Rent</option>
                <option value="water">Water</option>
              </select>
            </label>
            <label><span>Amount</span><input value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} disabled={locked} /></label>
            <button className="primary-button" disabled={loading || locked || workspace.tenants.length === 0}>Save payment</button>
          </form>

          <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/water-bills', waterBillForm) }}>
            <h2>Water bill</h2>
            <label>
              <span>Tenant</span>
              <select value={waterBillForm.tenantId} onChange={(event) => setWaterBillForm({ ...waterBillForm, tenantId: event.target.value })} disabled={locked}>
                <option value="">Select tenant</option>
                {workspace.tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}
              </select>
            </label>
            <label><span>Month</span><input value={waterBillForm.month} onChange={(event) => setWaterBillForm({ ...waterBillForm, month: event.target.value })} disabled={locked} /></label>
            <label><span>Amount</span><input value={waterBillForm.amount} onChange={(event) => setWaterBillForm({ ...waterBillForm, amount: event.target.value })} disabled={locked} /></label>
            <button className="primary-button" disabled={loading || locked || workspace.tenants.length === 0}>Save water bill</button>
          </form>

          <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/maintenance', maintenanceForm) }}>
            <h2>Log maintenance</h2>
            <label>
              <span>Property</span>
              <select value={maintenanceForm.propertyId} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, propertyId: event.target.value })} disabled={locked}>
                <option value="">Select property</option>
                {propertyOptions.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
              </select>
            </label>
            <label><span>Issue</span><input value={maintenanceForm.title} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, title: event.target.value })} disabled={locked} /></label>
            <button className="primary-button" disabled={loading || locked}>Save issue</button>
          </form>

          <form className="card form-grid" onSubmit={(event) => { event.preventDefault(); void onSubmit('/notices', noticeForm) }}>
            <h2>Create notice</h2>
            <label><span>Title</span><input value={noticeForm.title} onChange={(event) => setNoticeForm({ ...noticeForm, title: event.target.value })} disabled={locked} /></label>
            <label><span>Message</span><textarea rows={4} value={noticeForm.message} onChange={(event) => setNoticeForm({ ...noticeForm, message: event.target.value })} disabled={locked} /></label>
            <button className="primary-button" disabled={loading || locked}>Save notice</button>
          </form>
        </section>
      </main>
    </DashboardShell>
  )
}

function TenantDashboard({ workspace, loading, onRefresh, onLogout }: { workspace: Workspace; loading: boolean; onRefresh: () => void; onLogout: () => void }) {
  const tenant = workspace.tenants[0]

  return (
    <DashboardShell workspace={workspace} section="Tenant panel">
      <main className="dashboard-layout">
        <DashboardHeader workspace={workspace} loading={loading} onRefresh={onRefresh} onLogout={onLogout}>
          <p className="subtle-note">Tenant view is read-only and focuses on balances, notices, and maintenance updates.</p>
        </DashboardHeader>

        <section className="stats-grid stats-grid-wide">
          <MetricCard label="Monthly rent" value={tenant ? currency.format(tenant.monthlyRent) : 'KES 0'} />
          <MetricCard label="Rent balance" value={tenant ? currency.format(tenant.balance) : 'KES 0'} />
          <MetricCard label="Water balance" value={tenant ? currency.format(tenant.waterBalance) : 'KES 0'} />
          <MetricCard label="Due date" value={tenant ? tenant.rentDueDate : '-'} />
        </section>

        <section className="lists-grid three-up">
          <div className="card">
            <h2>My unit</h2>
            {workspace.properties.map((property) => (
              <div key={property.id} className="list-item">
                <strong>{property.name}</strong>
                <span>{property.location}</span>
                <small>{property.units.filter((unit) => unit.occupied).map((unit) => unit.name).join(', ')}</small>
              </div>
            ))}
          </div>
          <div className="card">
            <h2>Notices</h2>
            <div className="stack-list">
              {workspace.notices.length === 0 ? <p>No notices yet.</p> : workspace.notices.map((notice) => (
                <div key={notice.id} className="list-item">
                  <strong>{notice.title}</strong>
                  <small>{notice.message}</small>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <h2>Maintenance updates</h2>
            <div className="stack-list">
              {workspace.maintenanceIssues.length === 0 ? <p>No active issues.</p> : workspace.maintenanceIssues.map((issue) => (
                <div key={issue.id} className="list-item">
                  <strong>{issue.title}</strong>
                  <small>{issue.status}</small>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </DashboardShell>
  )
}

function RoleDashboardsApp() {
  const [mode, setMode] = useState<'signup' | 'login'>('signup')
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [authForm, setAuthForm] = useState({ name: 'Demo Landlord', email: 'landlord@rentflow.app', password: 'demo1234' })
  const [propertyForm, setPropertyForm] = useState<PropertyFormState>({ name: 'Sunset Apartments', location: 'Nairobi', units: 'A1:25000:500, A2:26000:550' })
  const [unitForm, setUnitForm] = useState<UnitFormState>({ propertyId: '', name: 'C1', monthlyRent: '28000', waterRate: '550' })
  const [caretakerForm, setCaretakerForm] = useState<CaretakerFormState>({ propertyId: '', fullName: 'Peter Maina', phone: '0700112233', email: 'caretaker@example.com', password: 'caretaker123' })
  const [tenantForm, setTenantForm] = useState<TenantFormState>({ propertyId: '', unitId: '', fullName: 'Jane Wanjiku', idNumber: '34567890', phone: '0712345678', email: 'tenant@example.com', password: 'tenant123', rentDueDate: '5', leaseStart: new Date().toISOString().slice(0, 10), leaseEnd: '', monthlyRent: '' })
  const [paymentForm, setPaymentForm] = useState<PaymentFormState>({ tenantId: '', amount: '25000', category: 'rent', method: 'MPesa', reference: 'QWE12345' })
  const [waterBillForm, setWaterBillForm] = useState<WaterBillFormState>({ tenantId: '', amount: '1500', month: new Date().toISOString().slice(0, 7) })
  const [maintenanceForm, setMaintenanceForm] = useState<MaintenanceFormState>({ propertyId: '', title: 'Water pump inspection', status: 'open' })
  const [noticeForm, setNoticeForm] = useState<NoticeFormState>({ propertyId: '', title: 'Rent reminder', message: 'Rent is due on the 5th of every month.' })

  const request = useCallback(async (path: string, options?: RequestInit) => {
    const response = await fetch(`${API_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    })

    const contentType = response.headers.get('content-type') || ''
    const isJson = contentType.includes('application/json')
    const payload = isJson ? await response.json() : await response.text()

    if (!response.ok) {
      const message = typeof payload === 'string'
        ? payload.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || 'Request failed.'
        : payload?.message || 'Request failed.'
      throw new Error(message)
    }

    return payload
  }, [])

  const loadWorkspace = useCallback(async (session: Session) => {
    setLoading(true)
    setError('')
    try {
      const data = await request(getSessionPath(session))
      setWorkspace(data)
      localStorage.setItem('rentflow-session', JSON.stringify(session))
      redirectTo(session.role)
    } catch (loadError) {
      localStorage.removeItem('rentflow-session')
      setError(loadError instanceof Error ? loadError.message : 'Could not load workspace.')
      redirectTo('auth')
    } finally {
      setLoading(false)
    }
  }, [request])

  useEffect(() => {
    if (!workspace) {
      redirectTo('auth')
    }
  }, [workspace])

  useEffect(() => {
    const firstPropertyId = workspace?.properties[0]?.id ?? ''
    if (!firstPropertyId) return

    setUnitForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
    setCaretakerForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
    setTenantForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
    setMaintenanceForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
    setNoticeForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
  }, [workspace])

  const propertyOptions = workspace?.properties ?? []
  const locked = workspace?.access.locked ?? false
  const availableUnits = useMemo(() => {
    if (!workspace || !tenantForm.propertyId) return []
    return workspace.properties.find((property) => property.id === tenantForm.propertyId)?.units ?? []
  }, [tenantForm.propertyId, workspace])

  const submitAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    setMessage('')

    try {
      const endpoint = mode === 'signup' ? '/auth/signup' : '/auth/login'
      const payload = endpoint === '/auth/signup' ? authForm : { email: authForm.email, password: authForm.password }
      const data = await request(endpoint, { method: 'POST', body: JSON.stringify(payload) })
      const session: Session = { role: data.workspace.currentUser.role, id: data.workspace.currentUser.id }
      setWorkspace(data.workspace)
      localStorage.setItem('rentflow-session', JSON.stringify(session))
      setMessage(data.message)
      redirectTo(session.role)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Authentication failed.')
    } finally {
      setLoading(false)
    }
  }

  const submitWorkspaceAction = async (
    path: string,
    body: Record<string, unknown>,
    onSuccess?: () => void,
    method: 'POST' | 'PUT' | 'DELETE' = 'POST',
  ) => {
    if (!workspace) return

    setLoading(true)
    setError('')
    setMessage('')

    try {
      const data = await request(`/landlords/${workspace.landlord.id}${path}`, {
        method,
        body: JSON.stringify({ actorRole: workspace.currentUser.role, actorId: workspace.currentUser.id, ...body }),
      })
      setWorkspace(data.workspace)
      setMessage(data.message)
      onSuccess?.()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Update failed.')
    } finally {
      setLoading(false)
    }
  }

  const logout = () => {
    localStorage.removeItem('rentflow-session')
    setWorkspace(null)
    setMessage('Signed out successfully.')
    setError('')
    redirectTo('auth')
  }

  const refreshCurrentWorkspace = () => {
    if (workspace) void loadWorkspace({ role: workspace.currentUser.role, id: workspace.currentUser.id })
  }

  return (
    <div className="app-shell">
      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      {!workspace && (
        <AuthScreen
          mode={mode}
          setMode={setMode}
          authForm={authForm}
          setAuthForm={setAuthForm}
          loading={loading}
          submitAuth={submitAuth}
        />
      )}

      {workspace?.currentUser.role === 'landlord' && (
        <LandlordDashboard
          workspace={workspace}
          loading={loading}
          locked={locked}
          propertyOptions={propertyOptions}
          availableUnits={availableUnits}
          propertyForm={propertyForm}
          setPropertyForm={setPropertyForm}
          unitForm={unitForm}
          setUnitForm={setUnitForm}
          caretakerForm={caretakerForm}
          setCaretakerForm={setCaretakerForm}
          tenantForm={tenantForm}
          setTenantForm={setTenantForm}
          noticeForm={noticeForm}
          setNoticeForm={setNoticeForm}
          onSubmit={submitWorkspaceAction}
          onRefresh={refreshCurrentWorkspace}
          onLogout={logout}
        />
      )}

      {workspace?.currentUser.role === 'caretaker' && (
        <CaretakerDashboard
          workspace={workspace}
          loading={loading}
          locked={locked}
          propertyOptions={propertyOptions}
          availableUnits={availableUnits}
          tenantForm={tenantForm}
          setTenantForm={setTenantForm}
          paymentForm={paymentForm}
          setPaymentForm={setPaymentForm}
          waterBillForm={waterBillForm}
          setWaterBillForm={setWaterBillForm}
          maintenanceForm={maintenanceForm}
          setMaintenanceForm={setMaintenanceForm}
          noticeForm={noticeForm}
          setNoticeForm={setNoticeForm}
          onSubmit={submitWorkspaceAction}
          onRefresh={refreshCurrentWorkspace}
          onLogout={logout}
        />
      )}

      {workspace?.currentUser.role === 'tenant' && (
        <TenantDashboard workspace={workspace} loading={loading} onRefresh={refreshCurrentWorkspace} onLogout={logout} />
      )}
    </div>
  )
}

export default RoleDashboardsApp
