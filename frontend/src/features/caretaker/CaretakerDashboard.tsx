import { useState } from 'react'
import { BarChart3, Building2, FileText, LayoutDashboard, ReceiptText, Users, Wrench } from 'lucide-react'
import { DashboardShell, Metric, SectionHeading } from '../../layouts/DashboardShell'
import { currency } from '../../services/format'
import type { DownloadAction, Workspace, WorkspaceAction } from '../../types'
import { FinanceView } from '../shared/FinanceView'
import { OperationsView } from '../shared/OperationsView'
import { PeopleView } from '../shared/PeopleView'
import { PropertiesView } from '../landlord/PropertiesView'
import { LeaseView } from '../shared/LeaseView'
import { ReportsView } from '../landlord/OverviewView'

type View = 'overview' | 'properties' | 'tenants' | 'leases' | 'finance' | 'operations' | 'reports'
const nav = [
  { id: 'overview' as const, label: 'Overview', icon: <LayoutDashboard size={18} /> },
  { id: 'properties' as const, label: 'Properties & units', icon: <Building2 size={18} /> },
  { id: 'tenants' as const, label: 'Tenants & leases', icon: <Users size={18} /> },
  { id: 'leases' as const, label: 'Lease management', icon: <FileText size={18} /> },
  { id: 'finance' as const, label: 'Billing & payments', icon: <ReceiptText size={18} /> },
  { id: 'operations' as const, label: 'Maintenance & notices', icon: <Wrench size={18} /> },
  { id: 'reports' as const, label: 'Reports', icon: <BarChart3 size={18} /> },
]

export function CaretakerDashboard({ workspace, loading, onAction, onDownload, onRefresh, onLogout }: { workspace: Workspace; loading: boolean; onAction: WorkspaceAction; onDownload: DownloadAction; onRefresh: () => void; onLogout: () => void }) {
  const [view, setView] = useState<View>(() => new URLSearchParams(window.location.search).has('cardPayment') ? 'finance' : 'overview')
  return <DashboardShell workspace={workspace} active={view} nav={nav} loading={loading} onNavigate={setView} onRefresh={onRefresh} onLogout={onLogout}>
    {view === 'overview' && <div className="page-stack">
      <section className="metrics-grid compact">
        <Metric label="Assigned properties" value={workspace.properties.length} onClick={() => setView('properties')} />
        <Metric label="Active tenants" value={workspace.summary.tenants} onClick={() => setView('tenants')} />
        <Metric label="Total arrears" value={currency.format(workspace.summary.arrears)} onClick={() => setView('finance')} />
        <Metric label="Water + garbage" value={currency.format(workspace.summary.waterOutstanding + workspace.summary.garbageOutstanding)} detail="Included in arrears" onClick={() => setView('finance')} />
        <Metric label="Open maintenance" value={workspace.summary.openMaintenance} onClick={() => setView('operations')} />
      </section>
      <section className="panel"><SectionHeading title="Assigned portfolio" description="Your account can only manage the properties listed here." /><div className="portfolio-list">{workspace.properties.map((property) => <div key={property.id}><strong>{property.name}</strong><span>{property.location}</span><small>{property.units.filter((unit) => unit.occupied).length}/{property.units.length} occupied</small></div>)}</div></section>
    </div>}
    {view === 'properties' && <PropertiesView workspace={workspace} locked={workspace.access.locked} onAction={onAction} caretakerMode />}
    {view === 'tenants' && <PeopleView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onRefresh={onRefresh} caretakerMode />}
    {view === 'leases' && <LeaseView workspace={workspace} locked={workspace.access.locked} onAction={onAction} />}
    {view === 'finance' && <FinanceView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onDownload={onDownload} onRefresh={onRefresh} />}
    {view === 'operations' && <OperationsView workspace={workspace} locked={workspace.access.locked} onAction={onAction} />}
    {view === 'reports' && <ReportsView workspace={workspace} onDownload={onDownload} />}
  </DashboardShell>
}
