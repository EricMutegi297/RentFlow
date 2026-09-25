import { CalendarClock, DoorOpen, FileText } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { currency, propertyName, shortDate } from '../../services/format'
import type { Tenant, Workspace, WorkspaceAction } from '../../types'

const leaseReferenceTime = Date.now()

function leaseState(tenant: Tenant) {
  if (tenant.status === 'vacated') return 'vacated'
  if (!tenant.leaseEnd) return 'active'
  return new Date(tenant.leaseEnd).getTime() < leaseReferenceTime ? 'expired' : 'active'
}

export function LeaseView({ workspace, locked, onAction, readOnly = false }: {
  workspace: Workspace
  locked: boolean
  onAction: WorkspaceAction
  readOnly?: boolean
}) {
  const leases = workspace.tenants.filter((tenant) => readOnly ? tenant.id === workspace.currentUser.id : true)
  const activeLeases = leases.filter((tenant) => leaseState(tenant) === 'active')

  const vacate = async (tenant: Tenant) => {
    const refund = window.prompt(`Deposit refund for ${tenant.fullName}`, String(tenant.depositBalance || 0))
    if (refund === null) return
    await onAction(`/tenants/${tenant.id}/vacate`, { depositRefund: refund })
  }

  return <div className="page-stack">
    <section className="metrics-grid compact">
      <div className="metric"><span>Active leases</span><strong>{activeLeases.length}</strong></div>
      <div className="metric"><span>Deposits held</span><strong>{currency.format(activeLeases.reduce((sum, tenant) => sum + (tenant.depositBalance || 0), 0))}</strong></div>
      <div className="metric"><span>Expiring soon</span><strong>{activeLeases.filter((tenant) => tenant.leaseEnd && new Date(tenant.leaseEnd).getTime() - leaseReferenceTime < 60 * 86400000).length}</strong></div>
    </section>

    <section className="panel">
      <SectionHeading title={readOnly ? 'My lease' : 'Lease management'} description={readOnly ? 'Your current tenancy agreement and deposit information.' : 'Review lease dates, deposits, documents and move-out status.'} />
      {leases.length === 0 ? <EmptyState><FileText size={28} /><strong>No lease records</strong><span>Lease details will appear after a tenant is registered.</span></EmptyState> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Tenant</th><th>Property</th><th>Lease period</th><th>Rent</th><th>Deposit</th><th>Status</th><th>Actions</th></tr></thead><tbody>{leases.map((tenant) => {
        const state = leaseState(tenant)
        return <tr key={tenant.id}>
          <td><strong>{tenant.fullName}</strong><small>{tenant.email}</small></td>
          <td>{propertyName(workspace.properties, tenant.propertyId)}</td>
          <td>{shortDate(tenant.leaseStart)} – {tenant.leaseEnd ? shortDate(tenant.leaseEnd) : 'Open-ended'}</td>
          <td>{currency.format(tenant.monthlyRent)}</td>
          <td>{currency.format(tenant.depositBalance || 0)}</td>
          <td><span className={`status-badge ${state}`}>{state}</span></td>
          <td><div className="row-actions">{tenant.leaseDocumentUrl && <a className="icon-button" href={tenant.leaseDocumentUrl} target="_blank" rel="noreferrer" title="Open lease document"><FileText size={16} /></a>}{!readOnly && tenant.status !== 'vacated' && <button className="secondary-button" disabled={locked} onClick={() => void vacate(tenant)}><DoorOpen size={16} /> Move out</button>}</div></td>
        </tr>
      })}</tbody></table></div>}
    </section>

    {readOnly && activeLeases[0] && <section className="panel"><SectionHeading title="Lease reminders" /><div className="detail-list"><div><CalendarClock size={18} /><span>{activeLeases[0].leaseEnd ? `Lease ends ${shortDate(activeLeases[0].leaseEnd)}.` : 'Your lease has no recorded end date.'}</span></div><div><FileText size={18} /><span>{activeLeases[0].leaseDocumentUrl ? 'Your lease document is available above.' : 'No lease document has been uploaded yet.'}</span></div></div></section>}
  </div>
}
