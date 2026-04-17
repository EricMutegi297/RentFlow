import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import badge from './assets/rentflow-badge.svg'

type Access = {
  status: 'trial' | 'active' | 'expired'
  locked: boolean
  daysLeft: number
  prompt: string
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
}

type Property = {
  id: string
  name: string
  location: string
  units: PropertyUnit[]
}

type Tenant = {
  id: string
  fullName: string
  phone: string
  monthlyRent: number
  balance: number
  unitId: string
}

type Caretaker = {
  id: string
  fullName: string
  propertyId: string
  phone: string
}

type Payment = {
  id: string
  tenantId: string
  amount: number
  method: string
  reference: string
  receiptNumber: string
  createdAt: string
}

type MaintenanceIssue = {
  id: string
  propertyId: string
  title: string
  status: string
}

type Notice = {
  id: string
  title: string
  message: string
}

type Workspace = {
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
    openMaintenance: number
  }
  properties: Property[]
  tenants: Tenant[]
  caretakers: Caretaker[]
  payments: Payment[]
  maintenanceIssues: MaintenanceIssue[]
  notices: Notice[]
  plans: string[]
}

const API_BASE = 'http://localhost:5100/api'
const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0,
})

const featureList = [
  '30-day free trial',
  'Private landlord workspace',
  'Property and unit setup',
  'Tenant and caretaker records',
  'Rent payments and arrears',
  'Maintenance, notices, and reports',
]

function App() {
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
    units: 'A1, A2, B1, B2',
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
    monthlyRent: '25000',
  })

  const [caretakerForm, setCaretakerForm] = useState({
    propertyId: '',
    fullName: 'Peter Maina',
    phone: '0700112233',
    email: 'caretaker@example.com',
  })

  const [paymentForm, setPaymentForm] = useState({
    tenantId: '',
    amount: '25000',
    method: 'MPesa',
    reference: 'QWE12345',
  })

  const [maintenanceForm, setMaintenanceForm] = useState({
    propertyId: '',
    title: 'Water pump inspection',
    status: 'open',
  })

  const [noticeForm, setNoticeForm] = useState({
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

  const loadWorkspace = useCallback(async (landlordId: string) => {
    setLoading(true)
    setError('')

    try {
      const data = await request(`/landlords/${landlordId}/workspace`)
      setWorkspace(data)
      localStorage.setItem('rentflow-session', landlordId)
    } catch (loadError) {
      localStorage.removeItem('rentflow-session')
      handleError(loadError)
    } finally {
      setLoading(false)
    }
  }, [request])

  useEffect(() => {
    const savedLandlordId = localStorage.getItem('rentflow-session')

    if (savedLandlordId) {
      void loadWorkspace(savedLandlordId)
    }
  }, [loadWorkspace])

  const propertyOptions = workspace?.properties ?? []

  const availableUnits = useMemo(() => {
    if (!workspace || !tenantForm.propertyId) {
      return []
    }

    return workspace.properties.find((property) => property.id === tenantForm.propertyId)?.units ?? []
  }, [tenantForm.propertyId, workspace])

  const locked = workspace?.access.locked ?? false

  const submitAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoading(true)
    setMessage('')
    setError('')

    try {
      const data = await request(`/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify(authForm),
      })

      setWorkspace(data.workspace)
      localStorage.setItem('rentflow-session', data.workspace.landlord.id)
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
        body: JSON.stringify(body),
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
    setMessage('Signed out successfully.')
    setError('')
  }

  return (
    <div className="app-shell">
      <header className="hero-panel">
        <div className="hero-copy">
          <span className="eyebrow">RentFlow MVP</span>
          <h1>Rental management built for landlords, caretakers, and subscription growth</h1>
          <p>
            Sign up a landlord, track the 30-day trial, manage properties and tenants, record rent,
            monitor arrears, and restore full access after subscription.
          </p>
          <div className="hero-actions">
            <a href="http://localhost:5100/api/health" target="_blank" rel="noreferrer">
              API status
            </a>
            <span className={`status-pill ${workspace?.access.status ?? 'trial'}`}>
              {workspace ? workspace.access.prompt : 'Ready for landlord onboarding'}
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
                <h2>{mode === 'signup' ? 'Create landlord account' : 'Log in to workspace'}</h2>
                <p>Start with the free trial and continue into paid access.</p>
              </div>
              <button className="ghost-button" onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}>
                Switch to {mode === 'signup' ? 'login' : 'signup'}
              </button>
            </div>

            <form className="form-grid" onSubmit={submitAuth}>
              {mode === 'signup' && (
                <label>
                  <span>Landlord name</span>
                  <input
                    value={authForm.name}
                    onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })}
                    placeholder="Enter landlord name"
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
                {loading ? 'Please wait...' : mode === 'signup' ? 'Start free trial' : 'Access workspace'}
              </button>
            </form>
          </section>

          <section className="card">
            <h2>Included in this build</h2>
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
                <h2>{workspace.landlord.name}&apos;s dashboard</h2>
                <p>
                  Plan: <strong>{workspace.landlord.plan}</strong> • Access: <strong>{workspace.access.status}</strong>
                </p>
              </div>
              <div className="header-actions">
                <button className="ghost-button" onClick={() => void loadWorkspace(workspace.landlord.id)}>
                  Refresh
                </button>
                <button className="ghost-button" onClick={logout}>
                  Logout
                </button>
              </div>
            </div>

            {locked && (
              <div className="locked-banner">
                Trial ended. New entries are locked until subscription payment is recorded.
              </div>
            )}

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
                Demo trial expiry
              </button>
            </div>
          </section>

          <section className="stats-grid">
            <div className="metric-card">
              <span>Properties</span>
              <strong>{workspace.summary.properties}</strong>
            </div>
            <div className="metric-card">
              <span>Occupancy</span>
              <strong>{workspace.summary.occupancyRate}%</strong>
            </div>
            <div className="metric-card">
              <span>Monthly rent</span>
              <strong>{currency.format(workspace.summary.monthlyCollection)}</strong>
            </div>
            <div className="metric-card">
              <span>Arrears</span>
              <strong>{currency.format(workspace.summary.arrears)}</strong>
            </div>
          </section>

          <section className="forms-grid">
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
                <span>Units or houses</span>
                <input
                  value={propertyForm.units}
                  onChange={(event) => setPropertyForm({ ...propertyForm, units: event.target.value })}
                  placeholder="A1, A2, B1"
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked}>
                Save property
              </button>
            </form>

            <form
              className="card form-grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitWorkspaceAction('/caretakers', caretakerForm)
              }}
            >
              <h2>Assign caretaker</h2>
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
                <span>Phone</span>
                <input
                  value={caretakerForm.phone}
                  onChange={(event) => setCaretakerForm({ ...caretakerForm, phone: event.target.value })}
                  disabled={locked}
                />
              </label>
              <button className="primary-button" disabled={loading || locked || propertyOptions.length === 0}>
                Save caretaker
              </button>
            </form>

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
                  {availableUnits
                    .filter((unit) => !unit.occupied)
                    .map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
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
              <label>
                <span>Monthly rent</span>
                <input
                  value={tenantForm.monthlyRent}
                  onChange={(event) => setTenantForm({ ...tenantForm, monthlyRent: event.target.value })}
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
              <h2>Record payment</h2>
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
                <span>Amount</span>
                <input
                  value={paymentForm.amount}
                  onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })}
                  disabled={locked}
                />
              </label>
              <label>
                <span>Reference</span>
                <input
                  value={paymentForm.reference}
                  onChange={(event) => setPaymentForm({ ...paymentForm, reference: event.target.value })}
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
              <h2>Create notice</h2>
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

          <section className="lists-grid">
            <div className="card">
              <h2>Properties and units</h2>
              {workspace.properties.length === 0 ? (
                <p>No properties yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.properties.map((property) => (
                    <div key={property.id} className="list-item">
                      <strong>{property.name}</strong>
                      <span>{property.location}</span>
                      <small>
                        {property.units.length} units • {property.units.filter((unit) => unit.occupied).length} occupied
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Tenants and arrears</h2>
              {workspace.tenants.length === 0 ? (
                <p>No tenants yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.tenants.map((tenant) => (
                    <div key={tenant.id} className="list-item">
                      <strong>{tenant.fullName}</strong>
                      <span>{tenant.phone}</span>
                      <small>
                        Rent {currency.format(tenant.monthlyRent)} • Balance {currency.format(tenant.balance)}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Payments and receipts</h2>
              {workspace.payments.length === 0 ? (
                <p>No payments yet.</p>
              ) : (
                <div className="stack-list">
                  {workspace.payments.map((payment) => (
                    <div key={payment.id} className="list-item">
                      <strong>{currency.format(payment.amount)}</strong>
                      <span>{payment.method} • {payment.reference}</span>
                      <small>{payment.receiptNumber}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <h2>Maintenance and notices</h2>
              <div className="stack-list">
                {workspace.maintenanceIssues.map((issue) => (
                  <div key={issue.id} className="list-item">
                    <strong>{issue.title}</strong>
                    <small>Status: {issue.status}</small>
                  </div>
                ))}
                {workspace.notices.map((notice) => (
                  <div key={notice.id} className="list-item">
                    <strong>{notice.title}</strong>
                    <small>{notice.message}</small>
                  </div>
                ))}
                {workspace.maintenanceIssues.length === 0 && workspace.notices.length === 0 && (
                  <p>No maintenance issues or notices yet.</p>
                )}
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  )
}

export default App
