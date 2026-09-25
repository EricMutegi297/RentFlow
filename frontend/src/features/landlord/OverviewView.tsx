import { useState } from 'react'
import { Activity, BarChart3, Download, FileSpreadsheet, PieChart, Printer, Search, ShieldCheck, Smartphone, TrendingUp } from 'lucide-react'
import { Metric, SectionHeading } from '../../layouts/DashboardShell'
import { currency, propertyName, shortDate } from '../../services/format'
import type { DownloadAction, Workspace, WorkspaceAction } from '../../types'

export function OverviewView({ workspace, onAction }: { workspace: Workspace; onAction: WorkspaceAction }) {
  const [phone, setPhone] = useState('')
  const [mpesa, setMpesa] = useState({ shortcode: workspace.landlord.mpesa?.shortcode || '', consumerKey: '', consumerSecret: '', passkey: '', callbackUrl: '', environment: workspace.landlord.mpesa?.environment || 'sandbox', enabled: true })
  const operationalActivity = workspace.auditLogs.filter((event) => event.action !== 'signed-in')
  const vacantUnits = Math.max(0, workspace.summary.units - workspace.summary.occupiedUnits)
  const expectedMonthlyRent = workspace.tenants.filter((tenant) => tenant.status !== 'vacated').reduce((sum, tenant) => sum + Number(tenant.monthlyRent || 0), 0)
  const currentMonth = new Date().toISOString().slice(0, 7)
  const previousMonthDate = new Date()
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1)
  const previousMonth = previousMonthDate.toISOString().slice(0, 7)
  const currentCollection = workspace.payments.filter((payment) => payment.createdAt.startsWith(currentMonth) && (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)
  const previousCollection = workspace.payments.filter((payment) => payment.createdAt.startsWith(previousMonth) && (payment.status || 'completed') === 'completed').reduce((sum, payment) => sum + payment.amount, 0)
  const collectionChange = previousCollection ? ((currentCollection - previousCollection) / previousCollection) * 100 : 0
  const expiringLeases = workspace.tenants.filter((tenant) => {
    if (tenant.status === 'vacated') return false
    const days = (new Date(tenant.leaseEnd).getTime() - Date.now()) / 86400000
    return days >= 0 && days <= 30
  }).length
  const highestVacancyProperty = [...workspace.properties].sort((a, b) => {
    const vacantA = a.units.length - a.units.filter((unit) => unit.occupied).length
    const vacantB = b.units.length - b.units.filter((unit) => unit.occupied).length
    return vacantB - vacantA
  })[0]
  return <div className="page-stack">
    <section className="metrics-grid landlord-overview-metrics">
      <Metric label="Properties" value={workspace.summary.properties} detail="In your portfolio" />
      <Metric label="Total units" value={workspace.summary.units} detail={`${workspace.summary.occupiedUnits} currently occupied`} />
      <Metric label="Occupied units" value={workspace.summary.occupiedUnits} detail={`${workspace.summary.occupancyRate}% occupancy`} />
      <Metric label="Vacant units" value={vacantUnits} detail="Available for leasing" />
      <Metric label="Monthly collection" value={currency.format(workspace.summary.monthlyCollection)} detail={`${currency.format(workspace.summary.totalIncome)} lifetime`} />
      <Metric label="Occupancy" value={`${workspace.summary.occupancyRate}%`} detail={`${workspace.summary.occupiedUnits} of ${workspace.summary.units} units`} />
      <Metric label="Rent arrears" value={currency.format(workspace.summary.arrears)} detail={`${workspace.summary.tenants} active tenants`} />
      <Metric label="Service charges" value={currency.format(workspace.summary.waterOutstanding + workspace.summary.garbageOutstanding)} detail={`${currency.format(workspace.summary.garbageOutstanding)} garbage`} />
      <Metric label="Open maintenance" value={workspace.summary.openMaintenance} detail="Across the portfolio" />
      <Metric label="Deposits held" value={currency.format(workspace.summary.depositsHeld)} detail="Active leases" />
    </section>
    <section className="panel smart-insights"><SectionHeading title="Smart analytics" description="Automated signals from your current portfolio." action={<BarChart3 size={19} color="#ec4899" />} /><div className="insight-grid"><div><strong>{collectionChange >= 0 ? 'Collection improved' : 'Collection declined'}</strong><span>{previousCollection ? `${Math.abs(collectionChange).toFixed(1)}% ${collectionChange >= 0 ? 'higher' : 'lower'} than last month.` : 'More monthly payment data is needed for comparison.'}</span></div><div><strong>{highestVacancyProperty ? `${highestVacancyProperty.name} vacancy watch` : 'Vacancy watch'}</strong><span>{highestVacancyProperty ? `${highestVacancyProperty.units.length - highestVacancyProperty.units.filter((unit) => unit.occupied).length} vacant units in this property.` : `${vacantUnits} vacant of ${workspace.summary.units} total units.`}</span></div><div><strong>{expiringLeases} lease{expiringLeases === 1 ? '' : 's'} expiring soon</strong><span>Review leases ending within the next 30 days.</span></div><div><strong>{currency.format(expectedMonthlyRent)} expected rent</strong><span>Based on active tenant monthly rents.</span></div></div></section>

    <section className="split-grid overview-grid">
      <div className="panel"><SectionHeading title="Portfolio health" description="A quick view of occupancy and receivables." />
        <div className="health-list">
          <div><span>Occupied units</span><div className="progress-track"><i style={{ width: `${workspace.summary.occupancyRate}%` }} /></div><strong>{workspace.summary.occupancyRate}%</strong></div>
          <div><span>Rent collected</span><div className="progress-track amber"><i style={{ width: `${Math.min(100, workspace.summary.totalIncome ? (workspace.summary.monthlyCollection / workspace.summary.totalIncome) * 100 : 0)}%` }} /></div><strong>{currency.format(workspace.summary.monthlyCollection)}</strong></div>
          <div><span>Resolved maintenance</span><div className="progress-track green"><i style={{ width: `${workspace.maintenanceIssues.length ? (workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length / workspace.maintenanceIssues.length) * 100 : 100}%` }} /></div><strong>{workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length}/{workspace.maintenanceIssues.length}</strong></div>
        </div>
      </div>
      <div className="panel"><SectionHeading title="Subscription" description="RentFlow platform M-Pesa subscription billing" />
        <div className="subscription-status"><ShieldCheck size={22} /><div><strong>{workspace.access.status === 'active' ? `${workspace.landlord.plan} plan active` : workspace.access.prompt}</strong><span>{workspace.landlord.subscriptionEndsAt ? `Renews ${shortDate(workspace.landlord.subscriptionEndsAt)}` : `${workspace.access.daysLeft} trial days remaining`}</span></div></div>
        <label><span>M-Pesa phone</span><input placeholder="0712 345 678" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
        <div className="plan-buttons">{workspace.plans.map((plan) => <button className="plan-button" key={plan.id} disabled={!phone} onClick={() => void onAction('/subscribe', { plan: plan.id, phone })}><span>{plan.label}</span><strong>{currency.format(plan.amount)}</strong><small>{plan.durationDays} days</small><Smartphone size={16} /></button>)}</div>
      </div>
    </section>

    <section className="panel form-panel"><SectionHeading title="Landlord M-Pesa settlement" description="Connect this landlord's PayBill or Till so tenant payments settle into the correct account." />
      <div className="form-grid three-columns">
        <label><span>PayBill/Till shortcode</span><input value={mpesa.shortcode} onChange={(event) => setMpesa({ ...mpesa, shortcode: event.target.value })} /></label>
        <label><span>Environment</span><select value={mpesa.environment} onChange={(event) => setMpesa({ ...mpesa, environment: event.target.value })}><option value="sandbox">Sandbox</option><option value="production">Production</option></select></label>
        <label><span>Callback URL</span><input type="url" placeholder="https://your-domain/api/mpesa/callback" value={mpesa.callbackUrl} onChange={(event) => setMpesa({ ...mpesa, callbackUrl: event.target.value })} /></label>
        <label><span>Consumer key</span><input type="password" value={mpesa.consumerKey} onChange={(event) => setMpesa({ ...mpesa, consumerKey: event.target.value })} /></label>
        <label><span>Consumer secret</span><input type="password" value={mpesa.consumerSecret} onChange={(event) => setMpesa({ ...mpesa, consumerSecret: event.target.value })} /></label>
        <label><span>Passkey</span><input type="password" value={mpesa.passkey} onChange={(event) => setMpesa({ ...mpesa, passkey: event.target.value })} /></label>
      </div>
      <div className="form-actions"><button className="primary-button" disabled={!mpesa.shortcode || !mpesa.consumerKey || !mpesa.consumerSecret || !mpesa.passkey || !mpesa.callbackUrl} onClick={() => void onAction('/mpesa-config', { ...mpesa, enabled: true })}>{workspace.landlord.mpesa?.configured ? 'Update M-Pesa account' : 'Connect M-Pesa account'}</button><span className="muted">{workspace.landlord.mpesa?.configured ? `${workspace.landlord.mpesa.environment} account configured` : 'No landlord account connected yet.'}</span></div>
    </section>

    <section className="panel"><SectionHeading title="Recent activity" description="Security and operational changes are recorded automatically." />
      <div className="activity-list">{operationalActivity.slice(0, 8).map((event) => <div key={event.id}><span className="activity-icon"><Activity size={15} /></span><div><strong>{event.actorName} {event.action} {event.entityType}</strong><span>{event.details || event.actorRole}</span></div><time>{shortDate(event.createdAt)}</time></div>)}{operationalActivity.length === 0 && <span className="muted">Activity will appear here as your team works.</span>}</div>
    </section>
    <LandlordAnalytics workspace={workspace} />
  </div>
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
    const total = tenant.balance + tenant.waterBalance + tenant.garbageBalance + tenant.depositBalance
    const matchesSearch = `${tenant.fullName} ${tenant.email} ${tenant.phone}`.toLowerCase().includes(reportSearch.toLowerCase().trim())
    const matchesFilter = reportFilter === 'all' || (reportFilter === 'arrears' && total > 0) || (reportFilter === 'punctual' && total <= 0)
    return matchesSearch && matchesFilter
  })
  const punctualTenants = [...activeTenants].sort((a, b) => {
    const balanceDifference = (a.balance + a.waterBalance + a.garbageBalance + a.depositBalance) - (b.balance + b.waterBalance + b.garbageBalance + b.depositBalance)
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
  const categoryTotals = (['rent', 'deposit', 'water', 'garbage'] as const).map((category) => ({
    category,
    label: category === 'garbage' ? 'Garbage' : category[0].toUpperCase() + category.slice(1),
    amount: completedPayments.filter((payment) => payment.category === category).reduce((sum, payment) => sum + payment.amount, 0)
  }))
  const maxBalance = Math.max(1, ...activeTenants.map((tenant) => tenant.balance + tenant.waterBalance + tenant.garbageBalance + tenant.depositBalance))
  const resolvedMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'resolved').length
  const inProgressMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'in-progress').length
  const openMaintenance = workspace.maintenanceIssues.filter((issue) => issue.status === 'open').length
  const paymentRate = workspace.summary.totalIncome + workspace.summary.arrears > 0
    ? Math.round((workspace.summary.totalIncome / (workspace.summary.totalIncome + workspace.summary.arrears)) * 100)
    : 0
  return <div className="page-stack">
    <section className="toolbar-band"><div><span className="eyebrow">Exports and statements</span><h2>Portfolio reporting</h2></div><div className="row-actions">{workspace.currentUser.role === 'landlord' && <button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/summary.csv`, 'rentflow-summary.csv')}><FileSpreadsheet size={17} /> Summary CSV</button>}<button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/payments.csv`, 'rentflow-payments.csv')}><FileSpreadsheet size={17} /> Payments CSV</button><button className="secondary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/water.csv`, 'rentflow-water.csv')}><FileSpreadsheet size={17} /> Water CSV</button><button className="secondary-button" onClick={() => window.print()}><Printer size={17} /> Print</button><button className="primary-button" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/reports/statement.pdf`, 'rentflow-statement.pdf')}><Download size={17} /> Download PDF</button></div></section>
    <section className="metrics-grid compact">
      <Metric label="Lifetime collections" value={currency.format(workspace.summary.totalIncome)} detail={`${completedPayments.length} completed payments`} />
      <Metric label="Collection rate" value={`${paymentRate}%`} detail="Collected vs outstanding rent" />
      <Metric label="Outstanding balance" value={currency.format(workspace.summary.arrears + workspace.summary.waterOutstanding + workspace.summary.garbageOutstanding)} detail="Rent, water and garbage" />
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
    <section className="panel"><SectionHeading title="Tenant receivables" description="Search the portfolio and identify accounts requiring follow-up." /><div className="table-toolbar"><label className="search-field"><Search size={16} /><input placeholder="Search tenant name, phone or email" value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} /></label><select value={reportFilter} onChange={(event) => setReportFilter(event.target.value as typeof reportFilter)}><option value="all">All active tenants</option><option value="arrears">With arrears</option><option value="punctual">Current accounts</option></select></div><div className="bar-chart">{[...filteredReportTenants].sort((a, b) => (b.balance + b.waterBalance + b.garbageBalance + b.depositBalance) - (a.balance + a.waterBalance + a.garbageBalance + a.depositBalance)).map((tenant) => { const total = tenant.balance + tenant.waterBalance + tenant.garbageBalance + tenant.depositBalance; return <div key={tenant.id}><span>{tenant.fullName}</span><div className="bar-track"><i style={{ width: `${(total / maxBalance) * 100}%` }} /></div><strong>{currency.format(total)}</strong></div> })}</div>{filteredReportTenants.length === 0 && <span className="muted">No tenants match this filter.</span>}</section>
    <section className="panel"><SectionHeading title="Most punctual tenants" description="Current accounts ranked by lowest balance, then completed payment activity." /><div className="table-wrap"><table className="data-table"><thead><tr><th>Rank</th><th>Tenant</th><th>Completed payments</th><th>Current balance</th><th>Standing</th></tr></thead><tbody>{punctualTenants.map((tenant, index) => { const total = tenant.balance + tenant.waterBalance + tenant.garbageBalance + tenant.depositBalance; return <tr key={tenant.id}><td>#{index + 1}</td><td><strong>{tenant.fullName}</strong><small>{propertyName(workspace.properties, tenant.propertyId)}</small></td><td>{tenantPaymentCount.get(tenant.id) || 0}</td><td>{currency.format(total)}</td><td><span className={`status-badge ${total <= 0 ? 'active' : 'trial'}`}>{total <= 0 ? 'Current' : 'Follow up'}</span></td></tr> })}</tbody></table></div></section>
    <section className="panel"><SectionHeading title="Subscription payments" /><div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Plan</th><th>Status</th><th>Amount</th></tr></thead><tbody>{workspace.subscriptionPayments.map((item) => <tr key={item.id}><td>{shortDate(item.createdAt)}</td><td>{item.plan}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td><td>{currency.format(item.amount)}</td></tr>)}</tbody></table></div></section>
  </div>
}
