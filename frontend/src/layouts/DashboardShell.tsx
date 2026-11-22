import type { ReactNode } from 'react'
import { Building2, LogOut, RefreshCw } from 'lucide-react'
import type { PlatformWorkspace, Workspace } from '../types'

export type NavItem<T extends string> = {
  id: T
  label: string
  icon: ReactNode
}

function roleLabel(role: Workspace['currentUser']['role'] | PlatformWorkspace['currentUser']['role']) {
  if (role === 'landlord') return 'Admin · Landlord'
  if (role === 'co_owner') return 'Co-owner'
  if (role === 'super_admin') return 'Super admin'
  return role.charAt(0).toUpperCase() + role.slice(1)
}

export function DashboardShell<T extends string>({
  workspace,
  active,
  nav,
  loading,
  onNavigate,
  onRefresh,
  onLogout,
  children,
}: {
  workspace: Workspace | PlatformWorkspace
  active: T
  nav: NavItem<T>[]
  loading: boolean
  onNavigate: (view: T) => void
  onRefresh: () => void
  onLogout: () => void
  children: ReactNode
}) {
  const workspaceLabel = 'landlord' in workspace
    ? workspace.currentUser.role === 'landlord'
      ? workspace.landlord.name
      : workspace.properties.length === 1
        ? workspace.properties[0].name
        : workspace.currentUser.role === 'tenant'
          ? 'Your property'
          : 'Property portfolio'
    : workspace.platform.name

  return (
    <div className="dashboard-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <img src="/nyumbara-mark.svg" alt="" className="brand-mark" />
          <div><strong>Nyumbara</strong><span>Property operations</span></div>
        </div>
        <div className="workspace-identity">
          <span className="avatar">{workspace.currentUser.name.slice(0, 1).toUpperCase()}</span>
          <div><strong>{workspace.currentUser.name}</strong><span>{roleLabel(workspace.currentUser.role)}</span></div>
        </div>
        <nav className="sidebar-nav" aria-label="Workspace navigation">
          {nav.map((item) => (
            <button key={item.id} className={active === item.id ? 'nav-button active' : 'nav-button'} onClick={() => onNavigate(item.id)}>
              {item.icon}<span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button className="icon-text-button" onClick={onRefresh} disabled={loading}><RefreshCw size={17} /> Refresh</button>
          <button className="icon-text-button" onClick={onLogout}><LogOut size={17} /> Sign out</button>
        </div>
      </aside>
      <main className="workspace-main">
        <header className="workspace-header">
          <div>
            <span className="eyebrow">{workspaceLabel}</span>
            <h1>{nav.find((item) => item.id === active)?.label}</h1>
          </div>
          <div className="header-meta">
            <span className={`status-badge ${'landlord' in workspace ? workspace.access.status : workspace.platform.access.status}`}>{'landlord' in workspace ? workspace.access.status : workspace.platform.access.status}</span>
            <span className="plan-label"><Building2 size={16} /> {'landlord' in workspace ? workspace.currentUser.role === 'co_owner' ? 'Property access' : workspace.landlord.plan : 'Platform control'}</span>
          </div>
        </header>
        {('landlord' in workspace ? workspace.access : workspace.platform.access).locked && <div className="alert warning">{('landlord' in workspace ? workspace.access : workspace.platform.access).prompt}</div>}
        {children}
      </main>
    </div>
  )
}

export function Metric({ label, value, detail, onClick, selected }: { label: string; value: string | number; detail?: string; onClick?: () => void; selected?: boolean }) {
  if (onClick) {
    return <button type="button" className={`metric metric-action${selected ? ' metric-selected' : ''}`} aria-pressed={selected} onClick={onClick}><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</button>
  }
  return <div className="metric"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>
}

export function SectionHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="section-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>
}
