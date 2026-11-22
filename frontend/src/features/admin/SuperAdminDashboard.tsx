import { Fragment, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Activity, AlertTriangle, Archive, Bell, Check, CheckCircle2, CreditCard, Download, Edit3, FileSpreadsheet, LayoutDashboard, Power, Printer, Search, Trash2, Users, X } from 'lucide-react'
import { DashboardShell, Metric, SectionHeading } from '../../layouts/DashboardShell'
import { ApiError, apiRequest } from '../../services/api'
import type { PlatformWorkspace } from '../../types'

type View = 'overview' | 'landlords' | 'subscriptions' | 'notifications' | 'activity'
type PaymentFilter = 'all' | 'successful' | 'pending' | 'failed'
type SubscriptionFilter = 'all' | SubscriptionTier

type SubscriptionTier = 'free-trial' | 'free' | 'basic' | 'standard' | 'premium' | 'enterprise' | 'unknown'

const subscriptionTierLabels: Record<SubscriptionTier, string> = {
  'free-trial': 'Free trial',
  free: 'Free',
  basic: 'Basic',
  standard: 'Standard',
  premium: 'Premium',
  enterprise: 'Enterprise',
  unknown: 'Pricing pending'
}

function normalizeStatus(status: string) {
  return status.trim().toLowerCase().replace(/[\s_]+/g, '-')
}

function statusTone(status: string) {
  const tones: Record<string, string> = {
    active: 'active',
    trial: 'trial',
    completed: 'completed',
    paid: 'completed',
    pending: 'pending',
    issued: 'pending',
    failed: 'failed',
    expired: 'expired',
    deactivated: 'deactivated',
    archived: 'archived',
    simulated: 'simulated'
  }
  return tones[normalizeStatus(status)] || 'neutral'
}

function statusLabel(status: string) {
  return normalizeStatus(status).replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function paymentPlanLabel(plan: string) {
  return statusLabel(plan)
}

function isFreeTrial(landlord: PlatformWorkspace['landlords'][number]) {
  return normalizeStatus(landlord.plan) === 'free-trial' || normalizeStatus(landlord.subscriptionStatus) === 'trial'
}

function landlordTiers(landlord: PlatformWorkspace['landlords'][number]) {
  if (isFreeTrial(landlord)) return [{ tier: 'free-trial' as const, count: 1, propertyNames: [] as string[] }]
  if (!landlord.subscriptionPricing) return [{ tier: 'unknown' as const, count: 1, propertyNames: [] }]
  const properties = landlord.subscriptionPricing.properties
  if (properties.length === 0) return [{ tier: 'free' as const, count: 1, propertyNames: [] }]
  const groups = new Map<SubscriptionTier, string[]>()
  for (const property of properties) {
    const names = groups.get(property.tier) || []
    names.push(property.propertyName)
    groups.set(property.tier, names)
  }
  return [...groups].map(([tier, propertyNames]) => ({ tier, count: propertyNames.length, propertyNames }))
}

function formatKsh(amount: number | null) {
  return amount === null ? 'Custom quote' : `KSh ${amount.toLocaleString('en-KE')}`
}

function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
  const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function SuperAdminDashboard({ workspace, onRefresh, onLogout, loading }: {
  workspace: PlatformWorkspace
  onRefresh: () => void
  onLogout: () => void
  loading: boolean
}) {
  const [active, setActive] = useState<View>('overview')
  const [query, setQuery] = useState('')
  const [landlordSubscriptionFilter, setLandlordSubscriptionFilter] = useState<SubscriptionFilter>('all')
  const [paymentPlanFilter, setPaymentPlanFilter] = useState<SubscriptionFilter>('all')
  const [editingId, setEditingId] = useState('')
  const [editForm, setEditForm] = useState({ name: '', email: '', username: '' })
  const [busyId, setBusyId] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    landlord: PlatformWorkspace['landlords'][number]
    status: 'active' | 'deactivated' | 'archived'
  } | null>(null)
  const [pendingDeletion, setPendingDeletion] = useState<PlatformWorkspace['landlords'][number] | null>(null)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('successful')
  const landlords = useMemo(() => workspace.landlords.filter((item) => {
    const matchesQuery = `${item.name} ${item.email} ${item.username || ''} ${item.plan}`.toLowerCase().includes(query.toLowerCase())
    const matchesSubscription = landlordSubscriptionFilter === 'all' || landlordTiers(item).some(({ tier }) => tier === landlordSubscriptionFilter)
    return matchesQuery && matchesSubscription
  }), [workspace.landlords, query, landlordSubscriptionFilter])
  const notifications = workspace.notifications || []
  const completedPayments = workspace.subscriptionPayments.filter((payment) => ['completed', 'paid'].includes(normalizeStatus(payment.status)))
  const pendingPayments = workspace.subscriptionPayments.filter((payment) => ['pending', 'issued'].includes(normalizeStatus(payment.status)))
  const failedPayments = workspace.subscriptionPayments.filter((payment) => ['failed', 'expired'].includes(normalizeStatus(payment.status)))
  const filteredSubscriptionPayments = paymentFilter === 'all'
    ? workspace.subscriptionPayments
    : paymentFilter === 'successful'
      ? completedPayments
      : paymentFilter === 'pending'
        ? pendingPayments
        : failedPayments
  const planFilteredSubscriptionPayments = filteredSubscriptionPayments.filter((payment) => {
    if (paymentPlanFilter === 'all') return true
    const landlord = workspace.landlords.find((item) => item.id === payment.landlordId)
    return landlord
      ? landlordTiers(landlord).some(({ tier }) => tier === paymentPlanFilter) || normalizeStatus(payment.plan) === paymentPlanFilter
      : normalizeStatus(payment.plan) === paymentPlanFilter
  })
  const subscriptionTrend = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index))
    const month = date.toISOString().slice(0, 7)
    const amount = completedPayments
      .filter((payment) => payment.createdAt.startsWith(month))
      .reduce((sum, payment) => sum + payment.amount, 0)
    return {
      label: new Intl.DateTimeFormat('en', { month: 'short' }).format(date),
      amount
    }
  })
  const maxSubscriptionRevenue = Math.max(1, workspace.summary.monthlyExpectedIncome, ...subscriptionTrend.map((item) => item.amount))
  const landlordGrowthTrend = Array.from({ length: 6 }, (_, index) => {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)
    monthStart.setMonth(monthStart.getMonth() - (5 - index))
    const nextMonthStart = new Date(monthStart)
    nextMonthStart.setMonth(nextMonthStart.getMonth() + 1)
    return {
      label: new Intl.DateTimeFormat('en', { month: 'short' }).format(monthStart),
      count: workspace.landlords.filter((landlord) => {
        const createdAt = new Date(landlord.createdAt).getTime()
        return Number.isFinite(createdAt) && createdAt < nextMonthStart.getTime()
      }).length
    }
  })
  const maxLandlordCount = Math.max(1, ...landlordGrowthTrend.map((item) => item.count))
  const landlordGrowthPoints = landlordGrowthTrend.map((item, index) => {
    const x = 36 + (index * 108.8)
    const y = 136 - ((item.count / maxLandlordCount) * 112)
    return { ...item, x, y }
  })
  const startEditing = (item: PlatformWorkspace['landlords'][number]) => {
    setEditingId(item.id)
    setEditForm({ name: item.name, email: item.email, username: item.username || '' })
    setFeedback('')
    setError('')
  }
  const saveLandlord = async (event: FormEvent<HTMLFormElement>, landlordId: string) => {
    event.preventDefault()
    setBusyId(landlordId)
    setFeedback('')
    setError('')
    try {
      const result = await apiRequest<{ message: string }>(`/platform-admin/landlords/${encodeURIComponent(landlordId)}`, {
        method: 'PUT',
        body: JSON.stringify(editForm)
      })
      setEditingId('')
      setFeedback(result.message)
      onRefresh()
    } catch (actionError) {
      setError(actionError instanceof ApiError ? actionError.message : actionError instanceof Error ? actionError.message : 'Could not update landlord.')
    } finally {
      setBusyId('')
    }
  }
  const requestStatusChange = (landlord: PlatformWorkspace['landlords'][number], status: 'active' | 'deactivated' | 'archived') => {
    setPendingStatusChange({ landlord, status })
    setFeedback('')
    setError('')
  }
  const changeStatus = async (item: PlatformWorkspace['landlords'][number], status: 'active' | 'deactivated' | 'archived') => {
    setBusyId(item.id)
    setFeedback('')
    setError('')
    try {
      const result = await apiRequest<{ message: string }>(`/platform-admin/landlords/${encodeURIComponent(item.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      })
      setFeedback(result.message)
      onRefresh()
    } catch (actionError) {
      setError(actionError instanceof ApiError ? actionError.message : actionError instanceof Error ? actionError.message : 'Could not change landlord status.')
    } finally {
      setBusyId('')
    }
  }
  const confirmStatusChange = async () => {
    if (!pendingStatusChange) return
    const { landlord, status } = pendingStatusChange
    setPendingStatusChange(null)
    await changeStatus(landlord, status)
  }
  const requestPermanentDelete = (landlord: PlatformWorkspace['landlords'][number]) => {
    setPendingDeletion(landlord)
    setDeleteConfirmation('')
    setFeedback('')
    setError('')
  }
  const confirmPermanentDelete = async () => {
    if (!pendingDeletion?.username || deleteConfirmation.trim().toLowerCase() !== pendingDeletion.username.trim().toLowerCase()) return
    const landlord = pendingDeletion
    setPendingDeletion(null)
    setBusyId(landlord.id)
    setFeedback('')
    setError('')
    try {
      const result = await apiRequest<{ message: string }>(`/platform-admin/landlords/${encodeURIComponent(landlord.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ username: deleteConfirmation.trim() })
      })
      setFeedback(result.message)
      onRefresh()
    } catch (actionError) {
      setError(actionError instanceof ApiError ? actionError.message : actionError instanceof Error ? actionError.message : 'Could not permanently delete landlord.')
    } finally {
      setBusyId('')
      setDeleteConfirmation('')
    }
  }
  const handleConfirmationKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') setPendingStatusChange(null)
  }
  const nav = [
    { id: 'overview' as const, label: 'Platform overview', icon: <LayoutDashboard size={17} /> },
    { id: 'landlords' as const, label: 'Landlord accounts', icon: <Users size={17} /> },
    { id: 'subscriptions' as const, label: 'Subscriptions', icon: <CreditCard size={17} /> },
    { id: 'notifications' as const, label: 'Notifications', icon: <Bell size={17} /> },
    { id: 'activity' as const, label: 'Audit activity', icon: <Activity size={17} /> },
  ]
  return <DashboardShell workspace={workspace} active={active} nav={nav} loading={loading} onNavigate={setActive} onRefresh={onRefresh} onLogout={onLogout}>
    {active === 'overview' && <main>
      <SectionHeading title="Platform health" description="A secure view of Nyumbara operations across every landlord workspace." />
      <div className="metrics-grid">
        <Metric label="Landlord accounts" value={workspace.summary.landlords} detail={`${workspace.summary.activeLandlords} active`} onClick={() => setActive('landlords')} />
        <Metric label="Properties" value={workspace.summary.properties} onClick={() => setActive('landlords')} />
        <Metric label="Units" value={workspace.summary.units} detail={`${workspace.summary.occupiedUnits} occupied · ${workspace.summary.vacantUnits} vacant`} onClick={() => setActive('landlords')} />
        <Metric label="Active tenants" value={workspace.summary.tenants} onClick={() => setActive('landlords')} />
        <Metric label="Monthly expected income" value={`KES ${workspace.summary.monthlyExpectedIncome.toLocaleString()}`} detail="Expected subscription revenue" onClick={() => setActive('subscriptions')} />
        <Metric label="Subscription revenue" value={`KES ${workspace.summary.subscriptions.toLocaleString()}`} detail="Completed payments" onClick={() => setActive('subscriptions')} />
        <Metric label="Open maintenance" value={workspace.summary.openMaintenance} onClick={() => setActive('activity')} />
      </div>
      <div className="dashboard-grid two-column">
        <button type="button" className="panel overview-chart-card" onClick={() => setActive('landlords')}>
          <SectionHeading title="Portfolio occupancy" />
          <div className="report-bar"><span>Occupied</span><strong>{workspace.summary.occupancyRate}%</strong><div className="bar-track"><i style={{ width: `${workspace.summary.occupancyRate}%` }} /></div></div>
          <p className="muted">{workspace.summary.occupiedUnits} of {workspace.summary.units} units occupied platform-wide.</p>
        </button>
        <button type="button" className="panel overview-chart-card" onClick={() => setActive('subscriptions')}>
          <SectionHeading title="Subscription revenue" description="Completed subscription collections over the last 6 months." />
          <div className="trend-chart compact-trend">
            {subscriptionTrend.map((item) => <div className="trend-column" key={item.label}>
              <strong>{item.amount ? `KSh ${item.amount.toLocaleString()}` : '—'}</strong>
              <div className="trend-bar-track"><i style={{ height: `${Math.max(item.amount ? 8 : 3, (item.amount / maxSubscriptionRevenue) * 100)}%` }} /></div>
              <span>{item.label}</span>
            </div>)}
          </div>
        </button>
        <button type="button" className="panel overview-chart-card" onClick={() => setActive('landlords')}>
          <SectionHeading title="Landlord growth" description="Cumulative landlord accounts by month, based on sign-up date." />
          <svg className="landlord-growth-chart" viewBox="0 0 600 180" role="img" aria-label="Cumulative landlord account growth by month">
            <title>Cumulative landlord accounts by month</title>
            {[24, 80, 136].map((y) => <line className="landlord-growth-gridline" key={y} x1="36" x2="580" y1={y} y2={y} />)}
            <polyline className="landlord-growth-line" points={landlordGrowthPoints.map(({ x, y }) => `${x},${y}`).join(' ')} />
            {landlordGrowthPoints.map((item) => <g key={item.label}>
              <circle className="landlord-growth-point" cx={item.x} cy={item.y} r="4" />
              <text className="landlord-growth-value" textAnchor="middle" x={item.x} y={Math.max(14, item.y - 10)}>{item.count}</text>
              <text className="landlord-growth-month" textAnchor="middle" x={item.x} y="164">{item.label}</text>
            </g>)}
          </svg>
        </button>
        <button type="button" className="panel overview-chart-card" onClick={() => setActive('activity')}>
          <SectionHeading title="Recent activity" />
          <div className="activity-list">{workspace.recentActivity.slice(0, 6).map((event) => <div className="activity-row" key={event.id}><strong>{event.action}</strong><span>{event.actorName} · {new Date(event.createdAt).toLocaleString()}</span></div>)}</div>
        </button>
        <button type="button" className="panel overview-chart-card" onClick={() => setActive('notifications')}>
          <SectionHeading title="Recent notifications" />
          <div className="activity-list">{notifications.slice(0, 4).map((notification) => <div className="activity-row" key={notification.id}><strong>{notification.title}</strong><span>{notification.message} · Email {statusLabel(notification.emailStatus)} · {new Date(notification.createdAt).toLocaleString()}</span></div>)}</div>
          {notifications.length === 0 && <p className="muted">New signups and properties will appear here.</p>}
        </button>
      </div>
    </main>}
    {active === 'landlords' && <section className="panel">
      <SectionHeading title="Landlord accounts" description="Edit details, manage workspace access, archive accounts, or permanently remove archived and deactivated accounts." action={<label className="search-control"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search landlords" /></label>} />
      {feedback && <div className="platform-feedback-banner success" role="status" aria-live="polite"><CheckCircle2 size={19} /><span>{feedback}</span></div>}
      {error && <div className="platform-feedback-banner error" role="alert" aria-live="assertive"><AlertTriangle size={19} /><span>{error}</span></div>}
      <div className="table-toolbar">
        <label><span>Subscription plan</span><select value={landlordSubscriptionFilter} onChange={(event) => setLandlordSubscriptionFilter(event.target.value as SubscriptionFilter)}>
          <option value="all">All plans</option>
          {Object.entries(subscriptionTierLabels).map(([tier, label]) => <option value={tier} key={tier}>{label}</option>)}
        </select></label>
        <span className="muted">{landlords.length} landlord{landlords.length === 1 ? '' : 's'} shown</span>
        <div className="row-actions">
          <button className="secondary-button" onClick={() => window.print()}><Printer size={16} /> Print</button>
          <button className="secondary-button" onClick={() => downloadCsv('nyumbara-landlords.csv', [
            ['Landlord', 'Email', 'Username', 'Account access', 'Subscription plan', 'Monthly price (KSh)', 'Subscription status', 'Properties', 'Units', 'Tenants'],
            ...landlords.map((item) => {
              const isTrial = isFreeTrial(item)
              const tiers = landlordTiers(item).map(({ tier }) => subscriptionTierLabels[tier]).join('; ')
              return [item.name, item.email, item.username || '', item.accountStatus || 'active', tiers, isTrial ? 0 : item.subscriptionPricing?.total ?? 'Custom quote', item.subscriptionStatus, item.properties, item.units, item.tenants]
            })
          ])}><FileSpreadsheet size={16} /> Export CSV</button>
        </div>
      </div>
      <div className="table-wrap platform-table-wrap"><table className="platform-table platform-landlord-table"><thead><tr><th>Landlord</th><th>Username</th><th>Account access</th><th>Subscription plan</th><th>Monthly price</th><th>Subscription</th><th>Properties</th><th>Units</th><th>Tenants</th><th>Actions</th></tr></thead><tbody>{landlords.length === 0
        ? <tr><td className="platform-empty-cell" colSpan={10}>{query || landlordSubscriptionFilter !== 'all' ? 'No landlords match the current filters.' : 'No landlord accounts are available.'}</td></tr>
        : landlords.map((item) => {
        const accountStatus = item.accountStatus || 'active'
        const disabled = busyId === item.id || loading
        const tiers = landlordTiers(item)
        const isTrial = isFreeTrial(item)
        const monthlyAmount = isTrial ? 0 : item.subscriptionPricing?.total ?? null
        return <Fragment key={item.id}>
          <tr>
            <td className="platform-landlord-cell"><strong>{item.name}</strong><small>{item.email}</small></td>
            <td>{item.username || '—'}</td>
            <td><span className={`status-badge ${statusTone(accountStatus)}`}>{statusLabel(accountStatus)}</span></td>
            <td><div className="platform-tier-list">{tiers.map(({ tier, count, propertyNames }) => <span className={`plan-tier-badge tier-${tier}`} key={tier} title={propertyNames.length ? propertyNames.join(', ') : undefined}>{subscriptionTierLabels[tier]}{count > 1 ? ` ×${count}` : ''}</span>)}</div><small className="platform-plan-caption">{isTrial ? 'Two-month trial' : `${paymentPlanLabel(item.plan)} billing`}</small></td>
            <td className="platform-amount-cell"><strong>{!isTrial && !item.subscriptionPricing ? 'Pricing pending' : formatKsh(monthlyAmount)}</strong><small>{isTrial ? 'No charge during trial' : !item.subscriptionPricing ? 'Pricing details updating' : item.subscriptionPricing.requiresEnterpriseQuote ? 'Contact us for pricing' : item.subscriptionPricing.discountPercent ? '10% multi-property discount' : 'per month'}</small></td>
            <td><span className={`status-badge ${statusTone(item.subscriptionStatus)}`}>{statusLabel(item.subscriptionStatus)}</span></td>
            <td className="platform-count-cell">{item.properties}</td><td className="platform-count-cell">{item.units}</td><td className="platform-count-cell">{item.tenants}</td>
            <td><div className="row-actions">
              <button className="icon-button" title="Edit landlord" aria-label={`Edit ${item.name}`} disabled={disabled} onClick={() => startEditing(item)}><Edit3 size={16} /></button>
              {accountStatus === 'active'
                ? <button className="icon-button" title="Deactivate landlord" aria-label={`Deactivate ${item.name}`} disabled={disabled} onClick={() => requestStatusChange(item, 'deactivated')}><Power size={16} /></button>
                : <button className="icon-button" title={accountStatus === 'archived' ? 'Restore landlord' : 'Activate landlord'} aria-label={`${accountStatus === 'archived' ? 'Restore' : 'Activate'} ${item.name}`} disabled={disabled} onClick={() => requestStatusChange(item, 'active')}><Check size={16} /></button>}
              {accountStatus !== 'archived' && <button className="icon-button danger" title="Archive landlord" aria-label={`Archive ${item.name}`} disabled={disabled} onClick={() => requestStatusChange(item, 'archived')}><Archive size={16} /></button>}
              {accountStatus !== 'active' && <button className="icon-button danger" title="Permanently delete landlord" aria-label={`Permanently delete ${item.name}`} disabled={disabled} onClick={() => requestPermanentDelete(item)}><Trash2 size={16} /></button>}
            </div></td>
          </tr>
          {editingId === item.id && <tr><td colSpan={10}><form className="form-grid four-columns" onSubmit={(event) => void saveLandlord(event, item.id)}>
            <label><span>Landlord name</span><input required minLength={2} value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} /></label>
            <label><span>Email</span><input required type="email" value={editForm.email} onChange={(event) => setEditForm({ ...editForm, email: event.target.value })} /></label>
            <label><span>Username</span><input required minLength={3} value={editForm.username} onChange={(event) => setEditForm({ ...editForm, username: event.target.value })} /></label>
            <div className="row-actions"><button className="primary-button" type="submit" disabled={disabled}><Check size={16} /> Save</button><button className="secondary-button" type="button" disabled={disabled} onClick={() => setEditingId('')}><X size={16} /> Cancel</button></div>
          </form></td></tr>}
        </Fragment>
      })}</tbody></table></div>
    </section>}
    {active === 'subscriptions' && <section className="panel platform-subscriptions-panel">
      <SectionHeading title="Subscription payments" description="Review payment outcomes alongside each landlord’s current property tiers and monthly pricing." />
      <div className="metrics-grid compact platform-payment-metrics">
        <Metric label="Payment attempts" value={workspace.subscriptionPayments.length} detail="All recorded attempts" onClick={() => setPaymentFilter('all')} selected={paymentFilter === 'all'} />
        <Metric label="Successful" value={completedPayments.length} detail="Payments completed" onClick={() => setPaymentFilter('successful')} selected={paymentFilter === 'successful'} />
        <Metric label="Pending" value={pendingPayments.length} detail="Awaiting confirmation" onClick={() => setPaymentFilter('pending')} selected={paymentFilter === 'pending'} />
        <Metric label="Failed" value={failedPayments.length} detail="Requires review" onClick={() => setPaymentFilter('failed')} selected={paymentFilter === 'failed'} />
      </div>
      <div className="table-toolbar">
        <label><span>Payment status</span><select value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value as PaymentFilter)}>
          <option value="successful">Successful</option>
          <option value="all">All payments</option>
          <option value="pending">Pending</option>
          <option value="failed">Failed</option>
        </select></label>
        <label><span>Subscription plan</span><select value={paymentPlanFilter} onChange={(event) => setPaymentPlanFilter(event.target.value as SubscriptionFilter)}>
          <option value="all">All plans</option>
          {Object.entries(subscriptionTierLabels).map(([tier, label]) => <option value={tier} key={tier}>{label}</option>)}
        </select></label>
        <span className="muted">{planFilteredSubscriptionPayments.length} result{planFilteredSubscriptionPayments.length === 1 ? '' : 's'} shown</span>
        <div className="row-actions">
          <button className="secondary-button" onClick={() => window.print()}><Printer size={16} /> Print</button>
          <button className="secondary-button" onClick={() => downloadCsv('nyumbara-subscription-payments.csv', [
            ['Date', 'Landlord', 'Email', 'Subscription plan', 'Payment amount (KSh)', 'Status'],
            ...planFilteredSubscriptionPayments.map((payment) => {
              const landlord = workspace.landlords.find((item) => item.id === payment.landlordId)
              const tiers = landlord ? landlordTiers(landlord).map(({ tier }) => subscriptionTierLabels[tier]).join('; ') : paymentPlanLabel(payment.plan)
              return [payment.createdAt, landlord?.name || 'Unknown landlord', landlord?.email || payment.landlordId, tiers, payment.amount, statusLabel(payment.status)]
            })
          ])}><Download size={16} /> Export CSV</button>
        </div>
      </div>
      <div className="table-wrap platform-table-wrap"><table className="platform-table platform-payment-table"><thead><tr><th>Date</th><th>Landlord</th><th>Subscription plan</th><th>Payment amount</th><th>Status</th></tr></thead><tbody>{planFilteredSubscriptionPayments.length === 0
        ? <tr><td className="platform-empty-cell" colSpan={5}>{workspace.subscriptionPayments.length === 0 ? 'No subscription payments have been recorded yet.' : 'No payments match the selected filters.'}</td></tr>
        : planFilteredSubscriptionPayments.map((payment) => {
          const landlord = workspace.landlords.find((item) => item.id === payment.landlordId)
          const tiers = landlord ? landlordTiers(landlord) : []
          return <tr key={payment.id}>
            <td className="platform-date-cell">{Number.isNaN(new Date(payment.createdAt).getTime()) ? '—' : new Intl.DateTimeFormat('en-KE', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(payment.createdAt))}</td>
            <td className="platform-landlord-cell"><strong>{landlord?.name || 'Unknown landlord'}</strong><small>{landlord?.email || payment.landlordId}</small></td>
            <td><div className="platform-payment-plan">{tiers.length > 0
              ? <div className="platform-tier-list">{tiers.map(({ tier, count, propertyNames }) => <span className={`plan-tier-badge tier-${tier}`} key={tier} title={propertyNames.length ? propertyNames.join(', ') : undefined}>{subscriptionTierLabels[tier]}{count > 1 ? ` ×${count}` : ''}</span>)}</div>
              : <span className={`plan-tier-badge tier-free`}>{paymentPlanLabel(payment.plan)}</span>}
              <small>{normalizeStatus(payment.plan) === 'free-trial' ? 'Trial access' : `${paymentPlanLabel(payment.plan)} billing`}</small>
            </div></td>
            <td className="platform-amount-cell">{formatKsh(payment.amount)}</td>
            <td><span className={`status-badge ${statusTone(payment.status)}`}>{statusLabel(payment.status)}</span></td>
          </tr>
        })}</tbody></table></div>
    </section>}
    {active === 'notifications' && <section className="panel">
      <SectionHeading title="Platform notifications" description="New landlord/manager signups and properties added across Nyumbara." />
      {notifications.length === 0
        ? <p className="muted">No platform notifications yet.</p>
        : <div className="activity-list">{notifications.map((notification) => <div className="activity-row" key={notification.id}>
          <strong>{notification.title}</strong>
          <span>{notification.message} · Email {statusLabel(notification.emailStatus)} · {new Date(notification.createdAt).toLocaleString()}</span>
        </div>)}</div>}
    </section>}
    {active === 'activity' && <section className="panel"><SectionHeading title="Audit activity" description="Platform events are retained for operational accountability." /><div className="activity-list">{workspace.recentActivity.map((event) => <div className="activity-row" key={event.id}><strong>{event.action} · {event.entityType}</strong><span>{event.actorName} ({event.actorRole}) · {new Date(event.createdAt).toLocaleString()}</span></div>)}</div></section>}
    {pendingStatusChange && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingStatusChange(null) }}>
      <section className="decision-dialog platform-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="landlord-status-dialog-title" aria-describedby="landlord-status-dialog-description" tabIndex={-1} onKeyDown={handleConfirmationKeyDown}>
        <div className={`dialog-icon ${pendingStatusChange.status === 'archived' ? 'danger' : pendingStatusChange.status === 'deactivated' ? 'warning' : ''}`}>
          {pendingStatusChange.status === 'archived' ? <Archive size={22} /> : pendingStatusChange.status === 'deactivated' ? <Power size={22} /> : <Check size={22} />}
        </div>
        <div>
          <span className="eyebrow">Landlord account</span>
          <h2 id="landlord-status-dialog-title">{pendingStatusChange.status === 'archived' ? 'Archive account?' : pendingStatusChange.status === 'deactivated' ? 'Deactivate account?' : 'Restore account access?'}</h2>
          <p id="landlord-status-dialog-description">
            {pendingStatusChange.status === 'archived'
              ? `Archive ${pendingStatusChange.landlord.name}? Sign-in will be blocked, but the landlord and associated records will be retained.`
              : pendingStatusChange.status === 'deactivated'
                ? `Deactivate ${pendingStatusChange.landlord.name}? Sign-in will be blocked for this landlord and workspace users. All data will be retained.`
                : `Restore ${pendingStatusChange.landlord.name}? This will allow sign-in to the landlord workspace again.`}
          </p>
        </div>
        <div className="dialog-actions">
          <button className="secondary-button" autoFocus onClick={() => setPendingStatusChange(null)}>Cancel</button>
          <button className={`primary-button ${pendingStatusChange.status === 'archived' || pendingStatusChange.status === 'deactivated' ? 'danger' : ''}`} disabled={Boolean(busyId)} onClick={() => void confirmStatusChange()}>
            {pendingStatusChange.status === 'archived' ? 'Archive account' : pendingStatusChange.status === 'deactivated' ? 'Deactivate account' : 'Restore access'}
          </button>
        </div>
      </section>
    </div>}
    {pendingDeletion && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingDeletion(null) }}>
      <section className="decision-dialog platform-confirm-dialog platform-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="landlord-delete-dialog-title" aria-describedby="landlord-delete-dialog-description" tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') setPendingDeletion(null) }}>
        <div className="dialog-icon danger"><Trash2 size={22} /></div>
        <div>
          <span className="eyebrow">Permanent deletion</span>
          <h2 id="landlord-delete-dialog-title">Delete {pendingDeletion.name}?</h2>
          <p id="landlord-delete-dialog-description">This permanently removes the landlord account, workspace users, properties, tenants, financial records, audit history, and uploaded files from Nyumbara. This cannot be undone. Enter the account username, <strong>{pendingDeletion.username || 'not set'}</strong>, to confirm. M-Pesa and card-provider records are managed externally and are not deleted by Nyumbara.</p>
        </div>
        <label className="platform-delete-confirmation">
          <span>Landlord username</span>
          <input autoFocus autoComplete="off" disabled={!pendingDeletion.username} placeholder={pendingDeletion.username ? 'Enter the username shown above' : 'Set a username before deleting'} value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} />
        </label>
        <div className="dialog-actions">
          <button className="secondary-button" onClick={() => setPendingDeletion(null)}>Cancel</button>
          <button className="primary-button danger" disabled={!pendingDeletion.username || deleteConfirmation.trim().toLowerCase() !== pendingDeletion.username.trim().toLowerCase() || Boolean(busyId)} onClick={() => void confirmPermanentDelete()}><Trash2 size={16} /> Delete permanently</button>
        </div>
      </section>
    </div>}
  </DashboardShell>
}
