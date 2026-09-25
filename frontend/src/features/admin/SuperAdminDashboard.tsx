import { useMemo, useState } from 'react'
import { Activity, CreditCard, LayoutDashboard, Search, Users } from 'lucide-react'
import { DashboardShell, Metric, SectionHeading } from '../../components/DashboardShell'
import type { PlatformWorkspace } from '../../types'

type View = 'overview' | 'landlords' | 'subscriptions' | 'activity'

export function SuperAdminDashboard({ workspace, onRefresh, onLogout, loading }: {
  workspace: PlatformWorkspace
  onRefresh: () => void
  onLogout: () => void
  loading: boolean
}) {
  const [active, setActive] = useState<View>('overview')
  const [query, setQuery] = useState('')
  const landlords = useMemo(() => workspace.landlords.filter((item) => `${item.name} ${item.email} ${item.plan}`.toLowerCase().includes(query.toLowerCase())), [workspace.landlords, query])
  const nav = [
    { id: 'overview' as const, label: 'Platform overview', icon: <LayoutDashboard size={17} /> },
    { id: 'landlords' as const, label: 'Landlord accounts', icon: <Users size={17} /> },
    { id: 'subscriptions' as const, label: 'Subscriptions', icon: <CreditCard size={17} /> },
    { id: 'activity' as const, label: 'Audit activity', icon: <Activity size={17} /> },
  ]
  return <DashboardShell workspace={workspace} active={active} nav={nav} loading={loading} onNavigate={setActive} onRefresh={onRefresh} onLogout={onLogout}>
    {active === 'overview' && <main>
      <SectionHeading title="Platform health" description="A secure view of RentFlow operations across every landlord workspace." />
      <div className="metrics-grid">
        <Metric label="Landlord accounts" value={workspace.summary.landlords} detail={`${workspace.summary.activeLandlords} active`} />
        <Metric label="Properties" value={workspace.summary.properties} />
        <Metric label="Units" value={workspace.summary.units} detail={`${workspace.summary.occupiedUnits} occupied · ${workspace.summary.vacantUnits} vacant`} />
        <Metric label="Active tenants" value={workspace.summary.tenants} />
        <Metric label="Subscription revenue" value={`KES ${workspace.summary.subscriptions.toLocaleString()}`} />
        <Metric label="Open maintenance" value={workspace.summary.openMaintenance} />
      </div>
      <div className="dashboard-grid two-column">
        <section className="panel"><SectionHeading title="Portfolio occupancy" /><div className="report-bar"><span>Occupied</span><strong>{workspace.summary.occupancyRate}%</strong><div className="bar-track"><i style={{ width: `${workspace.summary.occupancyRate}%` }} /></div></div><p className="muted">{workspace.summary.occupiedUnits} of {workspace.summary.units} units occupied platform-wide.</p></section>
        <section className="panel"><SectionHeading title="Recent activity" /><div className="activity-list">{workspace.recentActivity.slice(0, 6).map((event) => <div className="activity-row" key={event.id}><strong>{event.action}</strong><span>{event.actorName} · {new Date(event.createdAt).toLocaleString()}</span></div>)}</div></section>
      </div>
    </main>}
    {active === 'landlords' && <section className="panel"><SectionHeading title="Landlord accounts" description="Search account health without exposing tenant-level data." action={<label className="search-control"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search landlords" /></label>} /><div className="table-wrap"><table><thead><tr><th>Landlord</th><th>Plan</th><th>Status</th><th>Properties</th><th>Units</th><th>Tenants</th></tr></thead><tbody>{landlords.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.email}</small></td><td>{item.plan}</td><td><span className={`status-badge ${item.subscriptionStatus}`}>{item.subscriptionStatus}</span></td><td>{item.properties}</td><td>{item.units}</td><td>{item.tenants}</td></tr>)}</tbody></table></div></section>}
    {active === 'subscriptions' && <section className="panel"><SectionHeading title="Subscription payments" description="Monitor platform billing outcomes." /><div className="table-wrap"><table><thead><tr><th>Date</th><th>Landlord</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead><tbody>{workspace.subscriptionPayments.map((payment) => <tr key={payment.id}><td>{new Date(payment.createdAt).toLocaleDateString()}</td><td>{workspace.landlords.find((item) => item.id === payment.landlordId)?.name || payment.landlordId}</td><td>{payment.plan}</td><td>KES {payment.amount.toLocaleString()}</td><td>{payment.status}</td></tr>)}</tbody></table></div></section>}
    {active === 'activity' && <section className="panel"><SectionHeading title="Audit activity" description="Platform events are retained for operational accountability." /><div className="activity-list">{workspace.recentActivity.map((event) => <div className="activity-row" key={event.id}><strong>{event.action} · {event.entityType}</strong><span>{event.actorName} ({event.actorRole}) · {new Date(event.createdAt).toLocaleString()}</span></div>)}</div></section>}
  </DashboardShell>
}
