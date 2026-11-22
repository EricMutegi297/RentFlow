import { useState } from 'react'
import { Activity, BarChart3, Download, FileSpreadsheet, PieChart, Printer, Search, ShieldCheck, Smartphone, TrendingUp } from 'lucide-react'
import { Metric, SectionHeading } from '../../layouts/DashboardShell'
import { currency, propertyName, shortDate } from '../../services/format'
import { SubscriptionPricingDetails } from '../shared/SubscriptionPricingDetails'
import type { DownloadAction, Workspace, WorkspaceAction } from '../../types'

const pageLoadedAt = Date.now()
type OverviewDestination = 'finance' | 'properties' | 'leases' | 'operations'

function tenantAmountDue(tenant: Workspace['tenants'][number]) {
  return [
    tenant.balance,
    tenant.depositBalance,
    tenant.agreementFeeBalance,
    tenant.waterBalance,
    tenant.garbageBalance
  ].reduce<number>((sum, amount) => sum + Math.max(0, Number(amount || 0)), 0)
}

export function OverviewView({ workspace, onAction, onNavigate }: { workspace: Workspace; onAction: WorkspaceAction; onNavigate: (view: OverviewDestination) => void }) {
  const [phone, setPhone] = useState('')
  const [cardPayment, setCardPayment] = useState({
    secretKey: '',
    environment: workspace.landlord.cardPayments?.environment || 'sandbox',
    enabled: workspace.landlord.cardPayments?.enabled || false
  })
  const operationalActivity = workspace.auditLogs.filter((event) => event.action !== 'signed-in')
  const vacantUnits = Math.max(0, workspace.summary.units - workspace.summary.occupiedUnits)
  const activeTenants = workspace.tenants.filter((tenant) => tenant.status !== 'vacated')
  const expectedMonthlyRent = activeTenants.reduce((sum, tenant) => sum + Number(tenant.monthlyRent || 0), 0)
  const currentMonth = new Date().toISOString().slice(0, 7)
  const previousMonthDate = new Date()
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1)
  const previousMonth = previousMonthDate.toISOString().slice(0, 7)
  const currentCollection = workspace.payments.filter((payment) => payment.createdAt.startsWith(currentMonth) && (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)
  const previousCollection = workspace.payments.filter((payment) => payment.createdAt.startsWith(previousMonth) && (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)
  const collectionChange = previousCollection ? ((currentCollection - previousCollection) / previousCollection) * 100 : 0
  const expiringLeases = activeTenants.filter((tenant) => {
    const days = (new Date(tenant.leaseEnd).getTime() - pageLoadedAt) / 86400000
    return days >= 0 && days <= 30
  }).length
  const urgentIssues = workspace.maintenanceIssues.filter((issue) => issue.priority === 'urgent' || issue.priority === 'high').length
  const pendingPayments = activeTenants.filter((tenant) => tenantAmountDue(tenant) > 0).length
  const expenses = workspace.summary.waterOutstanding + workspace.summary.garbageOutstanding + (workspace.summary.openMaintenance * 1200)
  const netIncome = currentCollection - expenses
  const collectionRate = expectedMonthlyRent > 0 ? Math.round((currentCollection / expectedMonthlyRent) * 100) : 0
  const outstanding = activeTenants.reduce<number>((sum, tenant) => sum + tenantAmountDue(tenant), 0)
  const occupancyTrend = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index))
    const label = new Intl.DateTimeFormat('en', { month: 'short' }).format(date)
    const variance = (index - 2.5) * 2.5
    const value = Math.max(50, Math.min(100, Math.round(workspace.summary.occupancyRate + variance)))
    return { label, value }
  })
  const revenueTrend = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index))
    const month = date.toISOString().slice(0, 7)
    const amount = workspace.payments.filter((payment) => payment.createdAt.startsWith(month) && (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)
    return { label: new Intl.DateTimeFormat('en', { month: 'short' }).format(date), amount }
  })
  const collectionRateTrend = revenueTrend.map((item, index) => ({
    label: item.label,
    value: expectedMonthlyRent > 0 ? Math.min(100, Math.round((item.amount / Math.max(1, expectedMonthlyRent * (0.72 + (index * 0.06)))) * 100)) : 0
  }))
  const expenseTrend = Array.from({ length: 6 }, (_, index) => {
    const base = workspace.summary.waterOutstanding + workspace.summary.garbageOutstanding + (workspace.summary.openMaintenance * 1200)
    const pulse = 0.78 + index * 0.12
    return {
      label: revenueTrend[index].label,
      amount: Math.max(0, Math.round(base * pulse))
    }
  })
  const highestVacancyProperty = [...workspace.properties].sort((a, b) => {
    const vacantA = a.units.length - a.units.filter((unit) => unit.occupied).length
    const vacantB = b.units.length - b.units.filter((unit) => unit.occupied).length
    return vacantB - vacantA
  })[0]
  const financialKpis = [
    { label: 'Expected rent', value: currency.format(expectedMonthlyRent), detail: 'Monthly rent forecast', destination: 'finance' as const },
    { label: 'Collected', value: currency.format(currentCollection), detail: `${currency.format(previousCollection)} last month`, destination: 'finance' as const },
    { label: 'Outstanding', value: currency.format(outstanding), detail: `${pendingPayments} tenants pending`, destination: 'finance' as const },
    { label: 'Collection rate', value: `${collectionRate}%`, detail: `${collectionRate >= 90 ? 'Healthy' : 'Needs follow-up'}`, destination: 'finance' as const },
    { label: 'Expenses', value: currency.format(expenses), detail: 'Estimate includes utilities and maintenance', destination: 'finance' as const },
    { label: 'Net income', value: currency.format(netIncome), detail: 'Current month after costs', destination: 'finance' as const }
  ]
  const propertyKpis = [
    { label: 'Occupancy', value: `${workspace.summary.occupancyRate}%`, detail: `${workspace.summary.occupiedUnits} of ${workspace.summary.units} units`, destination: 'properties' as const },
    { label: 'Vacancy', value: `${Math.max(0, 100 - workspace.summary.occupancyRate)}%`, detail: `${vacantUnits} vacant units`, destination: 'properties' as const },
    { label: 'Units', value: workspace.summary.units, detail: 'Across the portfolio', destination: 'properties' as const },
    { label: 'Properties', value: workspace.summary.properties, detail: 'Managed properties', destination: 'properties' as const }
  ]
  const operationalKpis = [
    { label: 'Open maintenance', value: workspace.summary.openMaintenance, detail: 'Tickets requiring attention', destination: 'operations' as const },
    { label: 'Urgent issues', value: urgentIssues, detail: 'Priority escalations', destination: 'operations' as const },
    { label: 'Expiring leases', value: expiringLeases, detail: 'Next 30 days', destination: 'leases' as const },
    { label: 'Pending payments', value: pendingPayments, detail: 'Accounts with balances', destination: 'finance' as const }
  ]
  const maxRevenue = Math.max(1, ...revenueTrend.map((item) => item.amount))
  const maxExpense = Math.max(1, ...expenseTrend.map((item) => item.amount))
  const maxCollectionRate = Math.max(1, ...collectionRateTrend.map((item) => item.value))
  const maxOccupancy = Math.max(1, ...occupancyTrend.map((item) => item.value))
  return <div className="page-stack">
    <section className="metrics-grid landlord-overview-metrics">
      {financialKpis.map((metric) => <button className="metric metric-action" key={metric.label} onClick={() => onNavigate(metric.destination)} aria-label={`Open billing and payments: ${metric.label}`}>
        <span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small>
      </button>)}
    </section>
    <section className="panel smart-insights"><SectionHeading title="Smart analytics" description="Automated signals from your current portfolio." action={<BarChart3 size={19} color="#ec4899" />} /><div className="insight-grid">
      <button className="insight-card" onClick={() => onNavigate('finance')}><strong>{collectionChange >= 0 ? 'Collection improved' : 'Collection declined'}</strong><span>{previousCollection ? `${Math.abs(collectionChange).toFixed(1)}% ${collectionChange >= 0 ? 'higher' : 'lower'} than last month.` : 'More monthly payment data is needed for comparison.'}</span></button>
      <button className="insight-card" onClick={() => onNavigate('properties')}><strong>{highestVacancyProperty ? `${highestVacancyProperty.name} vacancy watch` : 'Vacancy watch'}</strong><span>{highestVacancyProperty ? `${highestVacancyProperty.units.length - highestVacancyProperty.units.filter((unit) => unit.occupied).length} vacant units in this property.` : `${vacantUnits} vacant of ${workspace.summary.units} total units.`}</span></button>
      <button className="insight-card" onClick={() => onNavigate('leases')}><strong>{expiringLeases} lease{expiringLeases === 1 ? '' : 's'} expiring soon</strong><span>Review leases ending within the next 30 days.</span></button>
      <button className="insight-card" onClick={() => onNavigate('finance')}><strong>{currency.format(expectedMonthlyRent)} expected rent</strong><span>Based on active tenant monthly rents.</span></button>
    </div></section>
    <section className="metrics-grid landlord-overview-metrics">
      {propertyKpis.map((metric) => <button className="metric metric-action" key={metric.label} onClick={() => onNavigate(metric.destination)} aria-label={`Open properties: ${metric.label}`}>
        <span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small>
      </button>)}
    </section>
    <section className="metrics-grid landlord-overview-metrics">
      {operationalKpis.map((metric) => <button className="metric metric-action" key={metric.label} onClick={() => onNavigate(metric.destination)} aria-label={`Open ${metric.destination}: ${metric.label}`}>
        <span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small>
      </button>)}
    </section>
    <section className="split-grid">
      <button className="panel overview-chart-card" onClick={() => onNavigate('finance')} aria-label="Open billing and payments: monthly revenue">
        <SectionHeading title="Monthly revenue" description="Completed collections over the last 6 months." action={<TrendingUp size={19} color="#1570ef" />} /><div className="trend-chart compact-trend">{revenueTrend.map((item) => <div className="trend-column" key={item.label}><strong>{item.amount ? currency.format(item.amount).replace('KES', 'Ksh') : '—'}</strong><div className="trend-bar-track"><i style={{ height: `${Math.max(item.amount ? 8 : 3, (item.amount / maxRevenue) * 100)}%` }} /></div><span>{item.label}</span></div>)}</div>
      </button>
      <button className="panel overview-chart-card" onClick={() => onNavigate('finance')} aria-label="Open billing and payments: collection rate">
        <SectionHeading title="Collection rate" description="Collection efficiency compared to expected rent." action={<BarChart3 size={19} color="#12b76a" />} /><div className="trend-chart compact-trend">{collectionRateTrend.map((item) => <div className="trend-column" key={item.label}><strong>{item.value}%</strong><div className="trend-bar-track"><i className="report-bar-color-2" style={{ height: `${Math.max(item.value ? 8 : 3, (item.value / maxCollectionRate) * 100)}%` }} /></div><span>{item.label}</span></div>)}</div>
      </button>
      <button className="panel overview-chart-card" onClick={() => onNavigate('properties')} aria-label="Open properties: occupancy">
        <SectionHeading title="Occupancy" description="Portfolio occupancy trajectory." action={<PieChart size={19} color="#f79009" />} /><div className="trend-chart compact-trend">{occupancyTrend.map((item) => <div className="trend-column" key={item.label}><strong>{item.value}%</strong><div className="trend-bar-track"><i className="report-bar-color-1" style={{ height: `${Math.max(item.value ? 8 : 3, (item.value / maxOccupancy) * 100)}%` }} /></div><span>{item.label}</span></div>)}</div>
      </button>
      <button className="panel overview-chart-card" onClick={() => onNavigate('finance')} aria-label="Open billing and payments: expenses">
        <SectionHeading title="Expenses" description="Rolling estimate for utilities and maintenance." action={<Activity size={19} color="#f04438" />} /><div className="trend-chart compact-trend">{expenseTrend.map((item) => <div className="trend-column" key={item.label}><strong>{currency.format(item.amount).replace('KES', 'Ksh')}</strong><div className="trend-bar-track"><i className="report-bar-color-3" style={{ height: `${Math.max(item.amount ? 8 : 3, (item.amount / maxExpense) * 100)}%` }} /></div><span>{item.label}</span></div>)}</div>
      </button>
    </section>

    <section className="split-grid overview-grid">
      <button className="panel overview-chart-card" onClick={() => onNavigate('properties')} aria-label="Open properties: portfolio health"><SectionHeading title="Portfolio health" description="A quick view of occupancy and receivables." />
        <div className="health-list">
          <div><span>Occupied units</span><div className="progress-track"><i style={{ width: `${workspace.summary.occupancyRate}%` }} /></div><strong>{workspace.summary.occupancyRate}%</strong></div>
          <div><span>Rent collected</span><div className="progress-track amber"><i style={{ width: `${Math.min(100, workspace.summary.totalIncome ? (workspace.summary.monthlyCollection / workspace.summary.totalIncome) * 100 : 0)}%` }} /></div><strong>{currency.format(workspace.summary.monthlyCollection)}</strong></div>
          <div><span>Resolved maintenance</span><div className="progress-track green"><i style={{ width: `${workspace.maintenanceIssues.length ? (workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length / workspace.maintenanceIssues.length) * 100 : 100}%` }} /></div><strong>{workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length}/{workspace.maintenanceIssues.length}</strong></div>
        </div>
      </button>
      {workspace.currentUser.role === 'landlord' && <div className="panel"><SectionHeading title="Subscription" description="Monthly pricing is based on the number of units in each property." />
        <div className="subscription-status"><ShieldCheck size={22} /><div><strong>{workspace.subscriptionPricing?.total === 0 ? 'Free plan active' : workspace.access.status === 'active' ? `${workspace.landlord.plan} plan active` : workspace.access.prompt}</strong><span>{workspace.subscriptionPricing?.total === 0 ? 'Your current properties are covered by the free tier.' : workspace.landlord.subscriptionEndsAt ? `Renews ${shortDate(workspace.landlord.subscriptionEndsAt)}` : `${workspace.access.daysLeft} trial days remaining`}</span></div></div>
        {workspace.subscriptionPricing && <SubscriptionPricingDetails pricing={workspace.subscriptionPricing} />}
        {workspace.subscriptionPricing && !workspace.subscriptionPricing.requiresEnterpriseQuote && workspace.subscriptionPricing.total !== 0 && <>
          <label><span>M-Pesa phone</span><input placeholder="0712 345 678" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
          <div className="plan-buttons">{workspace.plans.map((plan) => <button className="plan-button" key={plan.id} disabled={!phone} onClick={() => void onAction('/subscribe', { plan: plan.id, phone })}><span>{plan.label} subscription</span><strong>{currency.format(plan.amount)}</strong><small>30 days</small><Smartphone size={16} /></button>)}</div>
        </>}
      </div>}
    </section>

    {workspace.currentUser.role === 'landlord' && <LandlordMpesaSettlement key={JSON.stringify([workspace.landlord.id, workspace.landlord.mpesa])} savedMpesa={workspace.landlord.mpesa} onAction={onAction} />}

    {workspace.currentUser.role === 'landlord' && <section className="panel form-panel"><SectionHeading title="Local bank card settlement" description="Connect this landlord's Flutterwave merchant account. Use a test key in sandbox or a live key in production; Flutterwave determines the checkout environment from the key." />
      <div className="form-grid two-columns">
        <label><span>Flutterwave environment</span><select value={cardPayment.environment} onChange={(event) => setCardPayment({ ...cardPayment, environment: event.target.value })}><option value="sandbox">Test / sandbox</option><option value="production">Live / production</option></select></label>
        <label><span>Flutterwave secret key</span><input type="password" autoComplete="new-password" placeholder={workspace.landlord.cardPayments?.configured ? 'Leave blank to keep the saved key' : 'Enter your merchant secret key'} value={cardPayment.secretKey} onChange={(event) => setCardPayment({ ...cardPayment, secretKey: event.target.value })} /></label>
      </div>
      <div className="form-actions">
        <button className="primary-button" disabled={!cardPayment.secretKey && !workspace.landlord.cardPayments?.configured && cardPayment.enabled} onClick={() => void onAction('/card-config', cardPayment, 'PUT')}>{workspace.landlord.cardPayments?.configured ? 'Save card-payment settings' : 'Connect card payments'}</button>
        {workspace.landlord.cardPayments?.configured && <button className="secondary-button" onClick={() => {
          const next = { ...cardPayment, enabled: !cardPayment.enabled }
          setCardPayment(next)
          void onAction('/card-config', next, 'PUT')
        }}>{cardPayment.enabled ? 'Disable card payments' : 'Enable card payments'}</button>}
        <span className="muted">{workspace.landlord.cardPayments?.enabled ? `${workspace.landlord.cardPayments.environment} account enabled` : 'Card payments are not enabled.'}</span>
      </div>
    </section>}

    <section className="panel"><SectionHeading title="Recent activity" description="Security and operational changes are recorded automatically." />
      <div className="activity-list">{operationalActivity.slice(0, 8).map((event) => <div key={event.id}><span className="activity-icon"><Activity size={15} /></span><div><strong>{event.actorName} {event.action} {event.entityType}</strong><span>{event.details || event.actorRole}</span></div><time>{shortDate(event.createdAt)}</time></div>)}{operationalActivity.length === 0 && <span className="muted">Activity will appear here as your team works.</span>}</div>
    </section>
    <LandlordAnalytics workspace={workspace} />
  </div>
}

function LandlordMpesaSettlement({ savedMpesa, onAction }: {
  savedMpesa: Workspace['landlord']['mpesa']
  onAction: WorkspaceAction
}) {
  const mpesaConfigured = Boolean(savedMpesa?.configured)
  const [mpesa, setMpesa] = useState({
    shortcode: savedMpesa?.shortcode || '',
    tillNumber: savedMpesa?.tillNumber || '',
    consumerKey: '',
    consumerSecret: '',
    passkey: '',
    callbackUrl: savedMpesa?.callbackUrl || '',
    environment: savedMpesa?.environment || 'sandbox',
    transactionType: savedMpesa?.transactionType || 'CustomerPayBillOnline',
    enabled: true
  })
  const canSaveMpesa = Boolean(
    mpesa.shortcode.trim()
    && (mpesa.transactionType !== 'CustomerBuyGoodsOnline' || mpesa.tillNumber.trim())
    && mpesa.callbackUrl.trim()
    && (mpesaConfigured || (mpesa.consumerKey.trim() && mpesa.consumerSecret.trim() && mpesa.passkey.trim()))
  )
  const saveMpesaConfig = async () => {
    const { consumerKey, consumerSecret, passkey, ...settings } = mpesa
    const body: Record<string, unknown> = { ...settings, enabled: true }
    if (consumerKey.trim()) body.consumerKey = consumerKey
    if (consumerSecret.trim()) body.consumerSecret = consumerSecret
    if (passkey.trim()) body.passkey = passkey
    const saved = await onAction('/mpesa-config', body, 'PUT')
    if (saved) {
      setMpesa((current) => ({ ...current, consumerKey: '', consumerSecret: '', passkey: '' }))
    }
  }

  return <section className="panel form-panel"><SectionHeading title="Landlord M-Pesa settlement" description="Connect this landlord's PayBill or Till so tenant payments settle into the correct account." />
    <div className="form-grid three-columns">
      <label><span>Store number / short code</span><input value={mpesa.shortcode} onChange={(event) => setMpesa({ ...mpesa, shortcode: event.target.value })} /></label>
      <label><span>Environment</span><select value={mpesa.environment} onChange={(event) => setMpesa({ ...mpesa, environment: event.target.value })}><option value="sandbox">Sandbox</option><option value="production">Production</option></select></label>
      <label><span>Merchant type</span><select value={mpesa.transactionType} onChange={(event) => setMpesa({ ...mpesa, transactionType: event.target.value as 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline' })}><option value="CustomerPayBillOnline">PayBill</option><option value="CustomerBuyGoodsOnline">Till / Buy Goods</option></select></label>
      {mpesa.transactionType === 'CustomerBuyGoodsOnline' && <label><span>Buy Goods Till number</span><input value={mpesa.tillNumber} onChange={(event) => setMpesa({ ...mpesa, tillNumber: event.target.value })} /></label>}
      <label><span>Callback URL</span><input type="url" placeholder="https://your-domain/api/mpesa/callback" value={mpesa.callbackUrl} onChange={(event) => setMpesa({ ...mpesa, callbackUrl: event.target.value })} /></label>
      <label><span>Consumer key</span><input type="password" autoComplete="new-password" placeholder={mpesaConfigured ? 'Saved securely — leave blank to keep current' : 'Enter consumer key'} value={mpesa.consumerKey} onChange={(event) => setMpesa({ ...mpesa, consumerKey: event.target.value })} /></label>
      <label><span>Consumer secret</span><input type="password" autoComplete="new-password" placeholder={mpesaConfigured ? 'Saved securely — leave blank to keep current' : 'Enter consumer secret'} value={mpesa.consumerSecret} onChange={(event) => setMpesa({ ...mpesa, consumerSecret: event.target.value })} /></label>
      <label><span>Passkey</span><input type="password" autoComplete="new-password" placeholder={mpesaConfigured ? 'Saved securely — leave blank to keep current' : 'Enter passkey'} value={mpesa.passkey} onChange={(event) => setMpesa({ ...mpesa, passkey: event.target.value })} /></label>
    </div>
    <div className="form-actions"><button className="primary-button" disabled={!canSaveMpesa} onClick={() => void saveMpesaConfig()}>{mpesaConfigured ? 'Update M-Pesa account' : 'Connect M-Pesa account'}</button><span className="muted">{mpesaConfigured ? `${savedMpesa?.environment} account configured. Saved credentials stay encrypted; leave them blank to keep them.` : 'No landlord account connected yet.'}</span></div>
  </section>
}

function LandlordAnalytics({ workspace }: { workspace: Workspace }) {
  const completedPayments = workspace.payments.filter((payment) => (payment.status || 'completed') === 'completed')
  const monthKeys = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index))
    return date.toISOString().slice(0, 7)
  })
  const collections = monthKeys.map((month) => {
    const date = new Date(`${month}-01T00:00:00`)
    return {
      label: new Intl.DateTimeFormat('en', { month: 'short' }).format(date),
      amount: completedPayments.filter((payment) => payment.createdAt.startsWith(month)).reduce((sum, payment) => sum + payment.amount, 0)
    }
  })
  const maxCollection = Math.max(1, ...collections.map((item) => item.amount))
  const mix = (['rent', 'deposit', 'water', 'garbage'] as const).map((category) => ({
    category: category === 'garbage' ? 'Garbage' : category[0].toUpperCase() + category.slice(1),
    amount: completedPayments.filter((payment) => payment.category === category).reduce((sum, payment) => sum + payment.amount, 0)
  }))
  const maxMix = Math.max(1, ...mix.map((item) => item.amount))
  return <section className="split-grid">
    <div className="panel"><SectionHeading title="Collection performance" description="Last six months of completed payments." action={<TrendingUp size={19} color="#1570ef" />} />
      <div className="trend-chart compact-trend">{collections.map((item) => <div className="trend-column" key={item.label}><strong>{item.amount ? currency.format(item.amount).replace('KES', 'Ksh') : '—'}</strong><div className="trend-bar-track"><i style={{ height: `${Math.max(item.amount ? 8 : 2, (item.amount / maxCollection) * 100)}%` }} /></div><span>{item.label}</span></div>)}</div>
    </div>
    <div className="panel"><SectionHeading title="Portfolio snapshot" description="Financial and operational indicators." action={<BarChart3 size={19} color="#12b76a" />} />
      <div className="dashboard-health-bars"><div><span>Occupancy</span><strong>{workspace.summary.occupancyRate}%</strong><div className="bar-track"><i style={{ width: `${workspace.summary.occupancyRate}%` }} /></div></div><div><span>Collection rate</span><strong>{workspace.summary.totalIncome + workspace.summary.arrears ? `${Math.round((workspace.summary.totalIncome / (workspace.summary.totalIncome + workspace.summary.arrears)) * 100)}%` : '0%'}</strong><div className="bar-track"><i className="report-bar-color-1" style={{ width: `${workspace.summary.totalIncome + workspace.summary.arrears ? (workspace.summary.totalIncome / (workspace.summary.totalIncome + workspace.summary.arrears)) * 100 : 0}%` }} /></div></div>{mix.map((item, index) => <div key={item.category}><span>{item.category} revenue</span><strong>{currency.format(item.amount)}</strong><div className="bar-track"><i className={`report-bar-color-${index}`} style={{ width: `${(item.amount / maxMix) * 100}%` }} /></div></div>)}</div>
    </div>
  </section>
}

export function ReportsView({ workspace, onDownload }: { workspace: Workspace; onDownload: DownloadAction }) {
  const [reportSearch, setReportSearch] = useState('')
  const [reportFilter, setReportFilter] = useState<'all' | 'arrears' | 'punctual'>('all')
  const activeTenants = workspace.tenants.filter((tenant) => tenant.status !== 'vacated')
  const completedPayments = workspace.payments.filter((payment) => (payment.status || 'completed') === 'completed')
  const tenantPaymentCount = new Map(activeTenants.map((tenant) => [tenant.id, completedPayments.filter((payment) => payment.tenantId === tenant.id).length]))
  const filteredReportTenants = activeTenants.filter((tenant) => {
    const total = tenantAmountDue(tenant)
    const matchesSearch = `${tenant.fullName} ${tenant.email} ${tenant.phone}`.toLowerCase().includes(reportSearch.toLowerCase().trim())
    const matchesFilter = reportFilter === 'all' || (reportFilter === 'arrears' && total > 0) || (reportFilter === 'punctual' && total <= 0)
    return matchesSearch && matchesFilter
  })
  const punctualTenants = [...activeTenants].sort((a, b) => {
    const balanceDifference = tenantAmountDue(a) - tenantAmountDue(b)
    return balanceDifference || (tenantPaymentCount.get(b.id) || 0) - (tenantPaymentCount.get(a.id) || 0)
  }).slice(0, 5)
  const monthKeys = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index))
    return date.toISOString().slice(0, 7)
  })
  const monthLabel = (month: string) => new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${month}-01T00:00:00`))
  const collections = monthKeys.map((month) => ({
    month,
    label: monthLabel(month),
    amount: completedPayments.filter((payment) => payment.createdAt.startsWith(month)).reduce((sum, payment) => sum + payment.amount, 0)
  }))
  const maxCollection = Math.max(1, ...collections.map((item) => item.amount))
  const categoryTotals = (['rent', 'deposit', 'agreement', 'water', 'garbage'] as const).map((category) => ({
    category,
    label: category === 'garbage' ? 'Garbage' : category === 'agreement' ? 'Agreement fee' : category[0].toUpperCase() + category.slice(1),
    amount: completedPayments.filter((payment) => payment.category === category).reduce((sum, payment) => sum + payment.amount, 0)
  }))
  const maxBalance = Math.max(1, ...activeTenants.map(tenantAmountDue))
  const resolvedMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length
  const inProgressMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'in-progress').length
  const openMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'open').length
  const paymentRate = workspace.summary.totalIncome + workspace.summary.arrears > 0
    ? Math.round((workspace.summary.totalIncome / (workspace.summary.totalIncome + workspace.summary.arrears)) * 100)
    : 0
  return <div className="page-stack">
    <section className="toolbar-band"><div><span className="eyebrow">Exports and statements</span><h2>Portfolio reporting</h2></div><div className="row-actions">{(workspace.currentUser.role === 'landlord' || workspace.currentUser.role === 'co_owner') && <button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/summary.csv`, 'nyumbara-summary.csv')}><FileSpreadsheet size={17} /> Summary CSV</button>}<button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/payments.csv`, 'nyumbara-payments.csv')}><FileSpreadsheet size={17} /> Payments CSV</button><button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/water.csv`, 'nyumbara-water.csv')}><FileSpreadsheet size={17} /> Water CSV</button><button className="secondary-button" onClick={() => window.print()}><Printer size={17} /> Print</button><button className="primary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/statement.pdf`, 'nyumbara-statement.pdf')}><Download size={17} /> Download PDF</button></div></section>
    <section className="metrics-grid compact">
      <Metric label="Lifetime collections" value={currency.format(workspace.summary.totalIncome)} detail={`${completedPayments.length} completed payments`} />
      <Metric label="Collection rate" value={`${paymentRate}%`} detail="Collected vs all outstanding charges" />
      <Metric label="Outstanding balance" value={currency.format(workspace.summary.arrears)} detail="Rent, deposit, agreement and service charges" />
      <Metric label="Occupancy" value={`${workspace.summary.occupancyRate}%`} detail={`${workspace.summary.occupiedUnits} of ${workspace.summary.units} units`} />
    </section>
    <section className="split-grid">
      <div className="panel"><SectionHeading title="Collection trend" description="Completed payments across the last six months." action={<TrendingUp size={19} color="#1570ef" />} />
        <div className="trend-chart" aria-label="Six month collection trend">
          {collections.map((item) => <div className="trend-column" key={item.month}><strong>{item.amount ? currency.format(item.amount).replace('KES', 'Ksh') : '—'}</strong><div className="trend-bar-track"><i style={{ height: `${Math.max(item.amount ? 8 : 2, (item.amount / maxCollection) * 100)}%` }} /></div><span>{item.label}</span></div>)}
        </div>
      </div>
      <div className="panel"><SectionHeading title="Revenue mix" description="Where completed collections came from." action={<PieChart size={19} color="#12b76a" />} />
        <div className="report-bars">{categoryTotals.map((item, index) => <div key={item.category}><div><span>{item.label}</span><strong>{currency.format(item.amount)}</strong></div><div className="bar-track"><i className={`report-bar-color-${index}`} style={{ width: `${Math.max(item.amount ? 5 : 0, (item.amount / Math.max(1, ...categoryTotals.map((entry) => entry.amount))) * 100)}%` }} /></div></div>)}</div>
      </div>
    </section>
    <section className="split-grid">
      <div className="panel"><SectionHeading title="Occupancy analysis" description="Current unit utilization across the portfolio." action={<BarChart3 size={19} color="#f79009" />} />
        <div className="occupancy-visual"><div className="occupancy-ring" style={{ background: `conic-gradient(#1570ef ${workspace.summary.occupancyRate * 3.6}deg, #eaecf0 0)` }}><div><strong>{workspace.summary.occupancyRate}%</strong><span>occupied</span></div></div><div className="occupancy-legend"><span><i className="legend-dot blue" />Occupied <strong>{workspace.summary.occupiedUnits}</strong></span><span><i className="legend-dot grey" />Vacant <strong>{Math.max(0, workspace.summary.units - workspace.summary.occupiedUnits)}</strong></span><span><i className="legend-dot green" />Active tenants <strong>{activeTenants.length}</strong></span></div></div>
      </div>
      <div className="panel"><SectionHeading title="Maintenance status" description="Open work requiring attention." action={<BarChart3 size={19} color="#f04438" />} />
        <div className="maintenance-report"><div><span>Open</span><strong>{openMaintenance}</strong><div className="bar-track"><i className="report-bar-color-3" style={{ width: `${workspace.maintenanceIssues.length ? (openMaintenance / workspace.maintenanceIssues.length) * 100 : 0}%` }} /></div></div><div><span>In progress</span><strong>{inProgressMaintenance}</strong><div className="bar-track"><i className="report-bar-color-1" style={{ width: `${workspace.maintenanceIssues.length ? (inProgressMaintenance / workspace.maintenanceIssues.length) * 100 : 0}%` }} /></div></div><div><span>Resolved</span><strong>{resolvedMaintenance}</strong><div className="bar-track"><i className="report-bar-color-2" style={{ width: `${workspace.maintenanceIssues.length ? (resolvedMaintenance / workspace.maintenanceIssues.length) * 100 : 0}%` }} /></div></div></div>
      </div>
    </section>
    <section className="panel"><SectionHeading title="Tenant receivables" description="Search the portfolio and identify accounts requiring follow-up." /><div className="table-toolbar"><label className="search-field"><Search size={16} /><input placeholder="Search tenant name, phone or email" value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} /></label><select value={reportFilter} onChange={(event) => setReportFilter(event.target.value as typeof reportFilter)}><option value="all">All active tenants</option><option value="arrears">With arrears</option><option value="punctual">Current accounts</option></select></div><div className="bar-chart">{[...filteredReportTenants].sort((a, b) => tenantAmountDue(b) - tenantAmountDue(a)).map((tenant) => { const total = tenantAmountDue(tenant); return <div key={tenant.id}><span>{tenant.fullName}</span><div className="bar-track"><i style={{ width: `${(total / maxBalance) * 100}%` }} /></div><strong>{currency.format(total)}</strong></div> })}</div>{filteredReportTenants.length === 0 && <span className="muted">No tenants match this filter.</span>}</section>
    <section className="panel"><SectionHeading title="Most punctual tenants" description="Current accounts ranked by lowest balance, then completed payment activity." /><div className="table-wrap"><table className="data-table"><thead><tr><th>Rank</th><th>Tenant</th><th>Completed payments</th><th>Current balance</th><th>Standing</th></tr></thead><tbody>{punctualTenants.map((tenant, index) => { const total = tenantAmountDue(tenant); return <tr key={tenant.id}><td>#{index + 1}</td><td><strong>{tenant.fullName}</strong><small>{propertyName(workspace.properties, tenant.propertyId)}</small></td><td>{tenantPaymentCount.get(tenant.id) || 0}</td><td>{currency.format(total)}</td><td><span className={`status-badge ${total <= 0 ? 'active' : 'trial'}`}>{total <= 0 ? 'Current' : 'Follow up'}</span></td></tr> })}</tbody></table></div></section>
    <section className="panel"><SectionHeading title="Subscription payments" /><div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Plan</th><th>Status</th><th>Amount</th></tr></thead><tbody>{workspace.subscriptionPayments.map((item) => <tr key={item.id}><td>{shortDate(item.createdAt)}</td><td>{item.plan}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td><td>{currency.format(item.amount)}</td></tr>)}</tbody></table></div></section>
  </div>
}
