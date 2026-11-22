import { useState } from 'react'
import { BarChart3, Building2, FileText, LayoutDashboard, ReceiptText, UserRoundCheck, Users, Wrench } from 'lucide-react'
import { DashboardShell } from '../../layouts/DashboardShell'
import type { DownloadAction, Workspace, WorkspaceAction } from '../../types'
import { FinanceView } from '../shared/FinanceView'
import { OperationsView } from '../shared/OperationsView'
import { PeopleView } from '../shared/PeopleView'
import { OverviewView, ReportsView } from './OverviewView'
import { PropertiesView } from './PropertiesView'
import { LeaseView } from '../shared/LeaseView'

type View = 'overview' | 'properties' | 'people' | 'leases' | 'caretakers' | 'finance' | 'operations' | 'reports'
const nav = [
  { id: 'overview' as const, label: 'Overview', icon: <LayoutDashboard size={18} /> },
  { id: 'properties' as const, label: 'Properties', icon: <Building2 size={18} /> },
  { id: 'people' as const, label: 'People & leases', icon: <Users size={18} /> },
  { id: 'leases' as const, label: 'Lease management', icon: <FileText size={18} /> },
  { id: 'caretakers' as const, label: 'Caretakers', icon: <UserRoundCheck size={18} /> },
  { id: 'finance' as const, label: 'Billing & payments', icon: <ReceiptText size={18} /> },
  { id: 'operations' as const, label: 'Maintenance & notices', icon: <Wrench size={18} /> },
  { id: 'reports' as const, label: 'Reports', icon: <BarChart3 size={18} /> },
]

export function LandlordDashboard({ workspace, loading, onAction, onDownload, onRefresh, onLogout }: { workspace: Workspace; loading: boolean; onAction: WorkspaceAction; onDownload: DownloadAction; onRefresh: () => void; onLogout: () => void }) {
  const [view, setView] = useState<View>(() => new URLSearchParams(window.location.search).has('cardPayment') ? 'finance' : 'overview')
  return <DashboardShell workspace={workspace} active={view} nav={nav} loading={loading} onNavigate={setView} onRefresh={onRefresh} onLogout={onLogout}>
    {view === 'overview' && <OverviewView workspace={workspace} onAction={onAction} onNavigate={setView} />}
    {view === 'properties' && <PropertiesView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onOpenCaretakers={() => setView('caretakers')} />}
    {view === 'people' && <PeopleView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onRefresh={onRefresh} />}
    {view === 'leases' && <LeaseView workspace={workspace} locked={workspace.access.locked} onAction={onAction} />}
    {view === 'caretakers' && <PeopleView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onRefresh={onRefresh} initialTab="caretakers" />}
    {view === 'finance' && <FinanceView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onDownload={onDownload} onRefresh={onRefresh} />}
    {view === 'operations' && <OperationsView workspace={workspace} locked={workspace.access.locked} onAction={onAction} />}
    {view === 'reports' && <ReportsView workspace={workspace} onDownload={onDownload} />}
  </DashboardShell>
}
