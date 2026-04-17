import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import badge from './assets/rentflow-badge.svg'

type UserRole = 'landlord' | 'caretaker'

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
  units: PropertyUnit[]
}

type Tenant = {
  id: string
  propertyId: string
  unitId: string
  fullName: string
  phone: string
  monthlyRent: number
  balance: number
  waterBalance: number
  rentDueDate: string
}

type Caretaker = {
  id: string
  fullName: string
  propertyId: string
  phone: string
  email: string
}

type Payment = {
  id: string
  tenantId: string
  amount: number
  method: string
  reference: string
  receiptNumber: string
  createdAt: string
  category: 'rent' | 'water'
  updatedByRole: UserRole
}

type WaterBill = {
  id: string
  tenantId: string
  amount: number
  month: string
  status: string
}

type MaintenanceIssue = {
  id: string
  propertyId: string
  title: string
  status: string
  createdByRole: UserRole
}

type Notice = {
  id: string
  title: string
  message: string
  createdByRole: UserRole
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
  payments: Payment[]
  waterBills: WaterBill[]
  maintenanceIssues: MaintenanceIssue[]
  notices: Notice[]
  plans: string[]
}

type Session = {
  role: UserRole
  id: string
}

const API_BASE = 'http://localhost:5100/api'
const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0,
})

const featureList = [
  'Landlord signup with 30-day trial',
  'Caretaker accounts per property',
  'Apartment unit pricing and water rate',
  'Tenant registration by landlord or caretaker',
  'Rent and water bill updates',
  'Shared notices and maintenance logs',
]

const tenantDashboardIdeas = [
  'Current apartment and monthly rent summary',
  'Outstanding rent and water bill balances',
  'Payment history and downloadable receipts',
  'Maintenance ticket progress',
  'Notices from landlord and caretaker',
  'Caretaker contact and due-date reminders',
]

function RentFlowApp() {
  const [authRole, setAuthRole] = useState<UserRole>('landlord')
  const [mode, setMode] = useState<'signup' | 'login'>('signup')
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [authForm, setAuthForm] = useState({
    name: 'Demo Landlord',
    email: 'landlord@rentflow.app',
    password: 'demo1234',
  })

  const [propertyForm, setPropertyForm] = useState({
    name: 'Sunset Apartments',
    location: 'Nairobi',
    units: 'A1:25000:500, A2:26000:550',
  })

  const [unitForm, setUnitForm] = useState({
    propertyId: '',
    name: 'C1',
    monthlyRent: '28000',
    waterRate: '550',
  })

  const [caretakerForm, setCaretakerForm] = useState({
    propertyId: '',
    fullName: 'Peter Maina',
    phone: '0700112233',
    email: 'caretaker@example.com',
    password: 'caretaker123',
  })

  const [tenantForm, setTenantForm] = useState({
    propertyId: '',
    unitId: '',
    fullName: 'Jane Wanjiku',
    idNumber: '34567890',
    phone: '0712345678',
    email: 'jane@example.com',
    rentDueDate: '5',
    leaseStart: new Date().toISOString().slice(0, 10),
    leaseEnd: '',
    monthlyRent: '',
  })

  const [paymentForm, setPaymentForm] = useState({
    tenantId: '',
    amount: '25000',
    category: 'rent',
    method: 'MPesa',
    reference: 'QWE12345',
  })

  const [waterBillForm, setWaterBillForm] = useState({
    tenantId: '',
    amount: '1500',
    month: new Date().toISOString().slice(0, 7),
  })

  const [maintenanceForm, setMaintenanceForm] = useState({
    propertyId: '',
    title: 'Water pump inspection',
    status: 'open',
  })

  const [noticeForm, setNoticeForm] = useState({
    propertyId: '',
    title: 'Rent reminder',
    message: 'Rent is due on the 5th of every month.',
  })

  const handleError = (value: unknown) => {
    const text = value instanceof Error ? value.message : 'Something went wrong.'
    setError(text)
  }

  const request = useCallback(async (path: string, options?: RequestInit) => {
    const response = await fetch(`${API_BASE}${path}`, {
      headers: {
        'Content-Type': 'application/json',
      },
      ...options,
    })

    const data = await response.json()

    if (!response.ok) {
      throw new Error(data.message || 'Request failed.')
    }

    return data
  }, [])

  const loadWorkspace = useCallback(
    async (session: Session) => {
      setLoading(true)
      setError('')

      try {
        const path =
          session.role === 'caretaker'
            ? `/caretakers/${session.id}/workspace`
            : `/landlords/${session.id}/workspace`

        const data = await request(path)
        setWorkspace(data)
        localStorage.setItem('rentflow-session', JSON.stringify(session))
      } catch (loadError) {
        localStorage.removeItem('rentflow-session')
        handleError(loadError)
      } finally {
        setLoading(false)
      }
    },
    [request],
  )

  useEffect(() => {
    const raw = localStorage.getItem('rentflow-session')

    if (!raw) {
      return
    }

    try {
      const parsed = JSON.parse(raw) as Session
      if (parsed.id && parsed.role) {
        void loadWorkspace(parsed)
        return
      }
    } catch {
      void loadWorkspace({ role: 'landlord', id: raw })
    }
  }, [loadWorkspace])

  useEffect(() => {
    const firstPropertyId = workspace?.properties[0]?.id ?? ''

    if (firstPropertyId) {
      setUnitForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
      setCaretakerForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
      setTenantForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
      setMaintenanceForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
      setNoticeForm((prev) => ({ ...prev, propertyId: prev.propertyId || firstPropertyId }))
    }
  }, [workspace])

  const propertyOptions = workspace?.properties ?? []
  const isLandlord = workspace?.currentUser.role === 'landlord'
  const locked = workspace?.access.locked ?? false

  const availableUnits = useMemo(() => {
    if (!workspace || !tenantForm.propertyId) {
      return []
    }

    return workspace.properties.find((property) => property.id === tenantForm.propertyId)?.units ?? []
  }, [tenantForm.propertyId, workspace])

  const submitAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoading(true)
    setMessage('')
    setError('')

    try {
      const isCaretaker = authRole === 'caretaker'
      const endpoint = !isCaretaker && mode === 'signup' ? '/auth/signup' : '/auth/login'
      const payload =
        endpoint === '/auth/signup'
          ? authForm
          : { email: authForm.email, password: authForm.password, role: authRole }

      const data = await request(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      })

      const session: Session = {
        role: data.workspace.currentUser.role,
        id: data.workspace.currentUser.id,
      }

      setWorkspace(data.workspace)
      localStorage.setItem('rentflow-session', JSON.stringify(session))
      setMessage(data.message)
    } catch (authError) {
      handleError(authError)
    } finally {
      setLoading(false)
    }
  }

  const submitWorkspaceAction = async (
    path: string,
    body: Record<string, unknown>,
    onSuccess?: () => void,
  ) => {
    if (!workspace) {
      return
    }

    setLoading(true)
    setMessage('')
    setError('')

    try {
      const data = await request(`/landlords/${workspace.landlord.id}${path}`, {
        method: 'POST',
        body: JSON.stringify({
          actorRole: workspace.currentUser.role,
          actorId: workspace.currentUser.id,
          ...body,
        }),
      })

      setWorkspace(data.workspace)
      setMessage(data.message)
      onSuccess?.()
    } catch (actionError) {
      handleError(actionError)
    } finally {
      setLoading(false)
    }
  }

  const logout = () => {
    localStorage.removeItem('rentflow-session')
    setWorkspace(null)
    setError('')
    setMessage('Signed out successfully.')
  }

  return (
    <div className="app-shell">
      <header className="hero-panel">
        <div className="hero-copy">
          <span className="eyebrow">RentFlow</span>
          <h1>Landlord and caretaker rental workspace</h1>
          <p>
            Landlords sign up, add properties, set unit prices, create caretaker accounts, and
            control the workspace. Caretakers handle tenants, payments, water bills, maintenance,
            and notices for assigned properties.
          </p>
          <div className="hero-actions">
            <a href="http://localhost:5100/api/health" target="_blank" rel="noreferrer">
              API status
            </a>
            <span className={`status-pill ${workspace?.access.status ?? 'trial'}`}>
              {workspace ? workspace.access.prompt : 'Ready for landlord and caretaker login'}
            </span>
          </div>
        </div>
        <div className="hero-brand">
          <img src={badge} alt="RentFlow logo" className="brand-mark" />
        </div>
      </header>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      {!workspace ? (
        <main className="content-grid">
          <section className="card auth-card">
            <div className="card-heading">
              <div>
                <h2>{authRole === 'landlord' ? 'Landlord access' : 'Caretaker access'}</h2>
                <p>
                  {authRole === 'landlord'
                    ? 'Landlords can sign up or log in.'
                    : 'Caretakers log in using the account created by the landlord.'}
                </p>
              </div>
              {authRole === 'landlord' && (
                <button
                  className="ghost-button"
                  onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}
                >
                  Switch to {mode === 'signup' ? 'login' : 'signup'}
                </button>
              )}
            </div>

            <div className="segmented">
              <button
                type="button"
                className={authRole === 'landlord' ? 'primary-button' : 'ghost-button'}
                onClick={() => {
                  setAuthRole('landlord')
                  setMode('signup')
                }}
              >
                Landlord
              </button>
              <button
                type="button"
                className={authRole === 'caretaker' ? 'primary-button' : 'ghost-button'}
                onClick={() => {
                  setAuthRole('caretaker')
                  setMode('login')
                }}
              >
                Caretaker
              </button>
            </div>

            <form className="form-grid" onSubmit={submitAuth}>
              {authRole === 'landlord' && mode === 'signup' && (
                <label>
                  <span>Landlord name</span>
                  <input
                    value={authForm.name}
                    onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })}
                  />
                </label>
              )}

              <label>
                <span>Email</span>
                <input
                  type="email"
                  value={authForm.email}
                  onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })}
                />
              </label>

              <label>
                <span>Password</span>
                <input
                  type="password"
                  value={authForm.password}
                  onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })}
                />
              </label>

              <button type="submit" className="primary-button" disabled={loading}>
                {loading
                  ? 'Please wait...'
                  : authRole === 'caretaker'
                    ? 'Login as caretaker'
                    : mode === 'signup'
                      ? 'Start free trial'
                      : 'Login as landlord'}
              </button>
            </form>
          </section>

          <section className="card">
            <h2>Included workflow</h2>
            <div className="module-grid">
              {featureList.map((feature) => (
                <div key={feature} className="module-item">
                  {feature}
                </div>
              ))}
            </div>
          </section>
        </main>
      ) : (
        <main className="dashboard-layout">
          <section className="card wide-card">
            <div className="card-heading">
              <div>
                <h2>
                  {workspace.currentUser.name} • {workspace.currentUser.role === 'landlord' ? 'Landlord portal' : 'Caretaker portal'}
                </h2>
                <p>
                  Workspace owner: <strong>{workspace.landlord.name}</strong> • Plan:{' '}
                  <strong>{workspace.landlord.plan}</strong>
                </p>
              </div>
              <div className="header-actions">
                <button
                  className="ghost-button"
                  onClick={() =>
                    void loadWorkspace({
                      role: workspace.currentUser.role,
                      id: workspace.currentUser.id,
                    })
                  }
                >
                  Refresh
                </button>
                <button className="ghost-button" onClick={logout}>
                  Logout
                </button>
              </div>
            </div>

            {locked && (
              <div className="locked-banner">
                Trial ended. The landlord must activate a subscription to unlock new updates.
              </div>
            )}

            {isLandlord ? (
              <div className="hero-actions action-wrap">
                {workspace.plans.map((plan) => (
                  <button
                    key={plan}
                    className="primary-button compact"
                    onClick={() => void submitWorkspaceAction('/subscribe', { plan })}
                    disabled={loading}
                  >
                    Activate {plan}
                  </button>
                ))}
                <button
                  className="ghost-button"
                  onClick={() => void submitWorkspaceAction('/demo/expire', {})}
                  disabled={loading}
                >
                  Demo expiry
                </button>
              </div>
            ) : (
              <p className="subtle-note">Caretaker access is limited to the assigned property only.</p>
            )}
          </section>

          <section className="stats-grid stats-grid-wide">
            <div className="metric-card">
              <span>Properties</span>
              <strong>{workspace.summary.properties}</strong>
            </div>
            <div className="metric-card">
              <span>Units</span>
              <strong>{workspace.summary.units}</strong>
            </div>
            <div className="metric-card">
              <span>Occupancy</span>
              <strong>{workspace.summary.occupancyRate}%</strong>
            </div>
            <div className="metric-card">
              <span>Arrears</span>
              <strong>{currency.format(workspace.summary.arrears)}</strong>
            </div>
            <div className="metric-card">
              <span>Water due</span>
              <strong>{currency.format(workspace.summary.waterOutstanding)}</strong>
            </div>
          </section>

          <section className="forms-grid three-up">
            {isLandlord && (
              <form
                className="card form-grid"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitWorkspaceAction('/properties', propertyForm, () => {
                    setPropertyForm({ ...propertyForm, name: '', location: '', units: '' })
                  })
                }}
              >
                <h2>Add property</h2>
                <label>
                  <span>Property name</span>
                  <input
                    value={propertyForm.name}
                    onChange={(event) => setPropertyForm({ ...propertyForm, name: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Location</span>
                  <input
                    value={propertyForm.location}
                    onChange={(event) => setPropertyForm({ ...propertyForm, location: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Units format</span>
                  <input
                    value={propertyForm.units}
                    onChange={(event) => setPropertyForm({ ...propertyForm, units: event.target.value })}
                    placeholder="A1:25000:500, A2:26000:550"
                    disabled={locked}
                  />
                </label>
                <button className="primary-button" disabled={loading || locked}>
                  Save property
                </button>
              </form>
            )}

            {isLandlord && (
              <form
                className="card form-grid"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitWorkspaceAction(`/properties/${unitForm.propertyId}/units`, unitForm, () => {
                    setUnitForm({ ...unitForm, name: '', monthlyRent: '', waterRate: '' })
                  })
                }}
              >
                <h2>Add unit or house</h2>
                <label>
                  <span>Property</span>
                  <select
                    value={unitForm.propertyId}
                    onChange={(event) => setUnitForm({ ...unitForm, propertyId: event.target.value })}
                    disabled={locked}
                  >
                    <option value="">Select property</option>
                    {propertyOptions.map((property) => (
                      <option key={property.id} value={property.id}>
                        {property.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Unit name</span>
                  <input
                    value={unitForm.name}
                    onChange={(event) => setUnitForm({ ...unitForm, name: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Monthly rent</span>
                  <input
                    value={unitForm.monthlyRent}
                    onChange={(event) => setUnitForm({ ...unitForm, monthlyRent: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Water rate</span>
                  <input
                    value={unitForm.waterRate}
                    onChange={(event) => setUnitForm({ ...unitForm, waterRate: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>
                  Add unit
                </button>
              </form>
            )}

            {isLandlord && (
              <form
                className="card form-grid"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitWorkspaceAction('/caretakers', caretakerForm)
                }}
              >
                <h2>Create caretaker account</h2>
                <label>
                  <span>Property</span>
                  <select
                    value={caretakerForm.propertyId}
                    onChange={(event) => setCaretakerForm({ ...caretakerForm, propertyId: event.target.value })}
                    disabled={locked}
                  >
                    <option value="">Select property</option>
                    {propertyOptions.map((property) => (
                      <option key={property.id} value={property.id}>
                        {property.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Name</span>
                  <input
                    value={caretakerForm.fullName}
                    onChange={(event) => setCaretakerForm({ ...caretakerForm, fullName: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Email</span>
                  <input
                    value={caretakerForm.email}
                    onChange={(event) => setCaretakerForm({ ...caretakerForm, email: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <label>
                  <span>Password</span>
                  <input
                    value={caretakerForm.password}
                    onChange={(event) => setCaretakerForm({ ...caretakerForm, password: event.target.value })}
                    disabled={locked}
                  />
                </label>
                <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>
                  Save caretaker
                </button>
              </form>
            )}

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/tenants', tenantForm)
              }}
            >
              <h2>Register tenant</h2>
              <label>
                <span>Property</span>
                <select
                  value={tenantForm.propertyId}
                  onChange={(event) =>
                    setTenantForm({ ...tenantForm, propertyId: event.target.value, unitId: '' })
                  }
                  disabled={locked}
                >
                  <option value="">Select property</option>
                  {propertyOptions.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Unit</span>
                <select
                  value={tenantForm.unitId}
                  onChange={(event) => setTenantForm({ ...tenantForm, unitId: event.target.value })}
                  disabled={locked}
                >
                  <option value="">Select unit</option>
                  {availableUnits.filter((unit) => !unit.occupied).map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name} • {currency.format(unit.monthlyRent)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Tenant name</span>
                <input
                  value={tenantForm.fullName}
                  onChange={(event) => setTenantForm({ ...tenantForm, fullName: event.target.value })}
                  disabled={locked}
                />
              </label>
              <label>
                <span>Phone</span>
                <input
                  value={tenantForm.phone}
                  onChange={(event) => setTenantForm({ ...tenantForm, phone: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>
                Save tenant
              </button>
            </form>

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/payments', paymentForm)
              }}
            >
              <h2>Update payment</h2>
              <label>
                <span>Tenant</span>
                <select
                  value={paymentForm.tenantId}
                  onChange={(event) => setPaymentForm({ ...paymentForm, tenantId: event.target.value })}
                  disabled={locked}
                >
                  <option value="">Select tenant</option>
                  {workspace.tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Category</span>
                <select
                  value={paymentForm.category}
                  onChange={(event) => setPaymentForm({ ...paymentForm, category: event.target.value })}
                  disabled={locked}
                >
                  <option value="rent">Rent</option>
                  <option value="water">Water</option>
                </select>
              </label>
              <label>
                <span>Amount</span>
                <input
                  value={paymentForm.amount}
                  onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked || workspace.tenants.length === 0}>
                Save payment
              </button>
            </form>

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/water-bills', waterBillForm)
              }}
            >
              <h2>Update water bill</h2>
              <label>
                <span>Tenant</span>
                <select
                  value={waterBillForm.tenantId}
                  onChange={(event) => setWaterBillForm({ ...waterBillForm, tenantId: event.target.value })}
                  disabled={locked}
                >
                  <option value="">Select tenant</option>
                  {workspace.tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Month</span>
                <input
                  value={waterBillForm.month}
                  onChange={(event) => setWaterBillForm({ ...waterBillForm, month: event.target.value })}
                  disabled={locked}
                />
              </label>
              <label>
                <span>Amount</span>
                <input
                  value={waterBillForm.amount}
                  onChange={(event) => setWaterBillForm({ ...waterBillForm, amount: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked || workspace.tenants.length === 0}>
                Save water bill
              </button>
            </form>

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/maintenance', maintenanceForm)
              }}
            >
              <h2>Log maintenance</h2>
              <label>
                <span>Property</span>
                <select
                  value={maintenanceForm.propertyId}
                  onChange={(event) => setMaintenanceForm({ ...maintenanceForm, propertyId: event.target.value })}
                  disabled={locked}
                >
                  <option value="">Select property</option>
                  {propertyOptions.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Issue</span>
                <input
                  value={maintenanceForm.title}
                  onChange={(event) => setMaintenanceForm({ ...maintenanceForm, title: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>
                Save issue
              </button>
            </form>

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/notices', noticeForm)
              }}
            >
              <h2>Create tenant notice</h2>
              <label>
                <span>Property</span>
                <select
                  value={noticeForm.propertyId}
                  onChange={(event) => setNoticeForm({ ...noticeForm, propertyId: event.target.value })}
                  disabled={locked}
                >
                  <option value="">All current property tenants</option>
                  {propertyOptions.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Title</span>
                <input
                  value={noticeForm.title}
                  onChange={(event) => setNoticeForm({ ...noticeForm, title: event.target.value })}
                  disabled={locked}
                />
              </label>
              <label>
                <span>Message</span>
                <textarea
                  rows={4}
                  value={noticeForm.message}
                  onChange={(event) => setNoticeForm({ ...noticeForm, message: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked}>
                Save notice
              </button>
            </form>
          </section>

          <section className="lists-grid three-up">
            <div className="card">
              <h2>Properties and unit pricing</h2>
              {workspace.properties.length === 0 ? (
                <p>No properties yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.properties.map((property) => (
                    <div key={property.id} className="list-item">
                      <strong>{property.name}</strong>
                      <span>{property.location}</span>
                      <small>
                        {property.units.map((unit) => `${unit.name} • ${currency.format(unit.monthlyRent)}`).join(' | ')}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Caretaker accounts</h2>
              {workspace.caretakers.length === 0 ? (
                <p>No caretaker accounts yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.caretakers.map((caretaker) => (
                    <div key={caretaker.id} className="list-item">
                      <strong>{caretaker.fullName}</strong>
                      <span>{caretaker.email}</span>
                      <small>{caretaker.phone}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Tenants and balances</h2>
              {workspace.tenants.length === 0 ? (
                <p>No tenants yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.tenants.map((tenant) => (
                    <div key={tenant.id} className="list-item">
                      <strong>{tenant.fullName}</strong>
                      <span>Rent due on day {tenant.rentDueDate}</span>
                      <small>
                        Rent balance {currency.format(tenant.balance)} • Water balance {currency.format(tenant.waterBalance)}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Payments and water bills</h2>
              <div className="stack-list">
                {workspace.payments.map((payment) => (
                  <div key={payment.id} className="list-item">
                    <strong>
                      {payment.category === 'rent' ? 'Rent' : 'Water'} • {currency.format(payment.amount)}
                    </strong>
                    <span>{payment.method} • {payment.reference}</span>
                    <small>{payment.receiptNumber}</small>
                  </div>
                ))}
                {workspace.waterBills.map((bill) => (
                  <div key={bill.id} className="list-item">
                    <strong>Water bill • {currency.format(bill.amount)}</strong>
                    <small>{bill.month} • {bill.status}</small>
                  </div>
                ))}
                {workspace.payments.length === 0 && workspace.waterBills.length === 0 && (
                  <p>No payment or water activity yet.</p>
                )}
              </div>
            </div>

            <div className="card">
              <h2>Maintenance and notices</h2>
              <div className="stack-list">
                {workspace.maintenanceIssues.map((issue) => (
                  <div key={issue.id} className="list-item">
                    <strong>{issue.title}</strong>
                    <small>
                      {issue.status} • by {issue.createdByRole}
                    </small>
                  </div>
                ))}
                {workspace.notices.map((notice) => (
                  <div key={notice.id} className="list-item">
                    <strong>{notice.title}</strong>
                    <small>
                      {notice.message} • by {notice.createdByRole}
                    </small>
                  </div>
                ))}
                {workspace.maintenanceIssues.length === 0 && workspace.notices.length === 0 && (
                  <p>No maintenance or notices yet.</p>
                )}
              </div>
            </div>

            <div className="card">
              <h2>Tenant dashboard idea</h2>
              <div className="module-grid">
                {tenantDashboardIdeas.map((item) => (
                  <div key={item} className="module-item">
                    {item}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  )
}

export default RentFlowApp
