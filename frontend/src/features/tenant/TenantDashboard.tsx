import { useState } from 'react'
import { Bell, FileText, Home, LayoutDashboard, ReceiptText, ShieldCheck, Wrench } from 'lucide-react'
import { DashboardShell, Metric, SectionHeading } from '../../layouts/DashboardShell'
import { currency, propertyName, shortDate } from '../../services/format'
import type { DownloadAction, Workspace, WorkspaceAction } from '../../types'
import { FinanceView } from '../shared/FinanceView'
import { OperationsView } from '../shared/OperationsView'
import { LeaseView } from '../shared/LeaseView'

type View = 'home' | 'lease' | 'payments' | 'maintenance' | 'notices'
const nav = [
  { id: 'home' as const, label: 'My home', icon: <LayoutDashboard size={18} /> },
  { id: 'lease' as const, label: 'My lease', icon: <FileText size={18} /> },
  { id: 'payments' as const, label: 'Payments & bills', icon: <ReceiptText size={18} /> },
  { id: 'maintenance' as const, label: 'Maintenance', icon: <Wrench size={18} /> },
  { id: 'notices' as const, label: 'Notices', icon: <Bell size={18} /> },
]

export function TenantDashboard({ workspace, loading, onAction, onDownload, onRefresh, onLogout }: { workspace: Workspace; loading: boolean; onAction: WorkspaceAction; onDownload: DownloadAction; onRefresh: () => void; onLogout: () => void }) {
  const [view, setView] = useState<View>(() => new URLSearchParams(window.location.search).has('cardPayment') ? 'payments' : 'home')
  const tenant = workspace.tenants[0]
  const tenantAmountDue = Math.max(0,
    Number(tenant?.balance || 0) +
    Number(tenant?.depositBalance || 0) +
    Number(tenant?.agreementFeeBalance || 0) +
    Number(tenant?.waterBalance || 0) +
    Number(tenant?.garbageBalance || 0)
  )
  const property = workspace.properties[0]
  const unit = workspace.properties.find((item) => item.id === tenant?.propertyId)?.units.find((item) => item.id === tenant?.unitId) || property?.units[0]
  const tenantPayments = workspace.payments
    .filter((payment) => payment.tenantId === tenant?.id && (payment.status || 'completed') === 'completed')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const paymentMonths = Array.from(new Set(tenantPayments.map((payment) => payment.createdAt.slice(0, 7)))).slice(0, 6)
  const monthlyPayments = paymentMonths.map((month) => ({
    month,
    amount: tenantPayments.filter((payment) => payment.createdAt.startsWith(month)).reduce((sum, payment) => sum + payment.amount, 0),
    status: 'Paid'
  }))
  const nextDueDate = (() => {
    const date = new Date()
    const dueDay = Math.min(28, Math.max(1, Number(tenant?.rentDueDate || 5)))
    if (date.getDate() >= dueDay) date.setMonth(date.getMonth() + 1)
    date.setDate(dueDay)
    return date
  })()
  return <DashboardShell workspace={workspace} active={view} nav={nav} loading={loading} onNavigate={setView} onRefresh={onRefresh} onLogout={onLogout}>
    {tenant && workspace.currentUser.identityVerificationStatus === 'pending_review' && <section className="panel agreement-reminder" role="status">
      <ShieldCheck size={19} />
      <span>Your national ID image has been received. OCR is only a screening aid; a landlord, co-owner or manager must review it. You can continue using Nyumbara while review is pending.</span>
    </section>}
    {tenant && workspace.currentUser.agreementUploadDueAt && !workspace.currentUser.agreementUploaded && !workspace.currentUser.agreementUploadRequired && <section className="panel agreement-reminder" role="status">
      <FileText size={19} />
      <span>Please upload your signed tenancy agreement by {shortDate(workspace.currentUser.agreementUploadDueAt)}. Access will be restricted if it is not uploaded within the first week.</span>
    </section>}
    {tenant && Number(tenant.agreementFeeBalance || 0) > 0 && <section className="panel agreement-reminder" role="status">
      <FileText size={19} />
      <span>Unpaid agreement fee: {currency.format(tenant.agreementFeeBalance || 0)}. It is included in your total amount due of {currency.format(tenantAmountDue)}.</span>
    </section>}
    {view === 'home' && <div className="page-stack">
      <section className="metrics-grid compact">
        <Metric label="Monthly rent" value={currency.format(tenant?.monthlyRent || 0)} onClick={() => setView('lease')} />
        <Metric label="Rent balance" value={currency.format(tenant?.balance || 0)} onClick={() => setView('payments')} />
        <Metric label="Agreement fee due" value={currency.format(tenant?.agreementFeeBalance || 0)} onClick={() => setView('payments')} />
        <Metric label="Water balance" value={currency.format(tenant?.waterBalance || 0)} onClick={() => setView('payments')} />
        <Metric label="Garbage balance" value={currency.format(tenant?.garbageBalance || 0)} onClick={() => setView('payments')} />
        <Metric label="Deposit held" value={currency.format(tenant?.depositBalance || 0)} onClick={() => setView('lease')} />
        <Metric label="My payment standing" value={tenantAmountDue <= 0 ? 'Current' : 'Amount due'} detail={`Total due ${currency.format(tenantAmountDue)}`} onClick={() => setView('payments')} />
      </section>
      {tenant?.unsettledRentMonths && tenant.unsettledRentMonths.length > 0 && <section className="panel"><SectionHeading title="Unsettled rent by month" description="Monthly amounts use your current rent rate." action={<button className="primary-button" onClick={() => setView('payments')}>Pay unsettled rent</button>} /><div className="compact-list">{tenant.unsettledRentMonths.map((item) => <div className="compact-row" key={item.month}><span>{new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(`${item.month}-01T12:00:00`))}</span><strong>{currency.format(item.amount)}</strong></div>)}</div></section>}
      <section className="split-grid">
        <div className="panel"><SectionHeading title="Current unit" /><dl className="detail-list">
          <div><dt>Unit</dt><dd>{unit?.name || '-'}</dd></div>
          <div><dt>Monthly rent</dt><dd>{currency.format(tenant?.monthlyRent || 0)}</dd></div>
          <div><dt>Total amount due</dt><dd>{currency.format(tenantAmountDue)}</dd></div>
          <div><dt>Next due date</dt><dd>{shortDate(nextDueDate.toISOString())}</dd></div>
          <div><dt>Lease period</dt><dd>Monthly tenancy · active until move-out</dd></div>
        </dl></div>
        <div className="panel"><SectionHeading title="Lease details" /><dl className="detail-list">
          <div><dt>Property</dt><dd>{propertyName(workspace.properties, tenant?.propertyId || '')}</dd></div>
          <div><dt>Lease period</dt><dd>Monthly tenancy · active until move-out</dd></div>
          <div><dt>Water rate</dt><dd>{currency.format(unit?.waterRate || 0)} / unit</dd></div>
          <div><dt>Maintenance requests</dt><dd>{workspace.maintenanceIssues.filter((issue) => issue.status !== 'resolved').length} active</dd></div>
          <div><dt>Unread notices</dt><dd>{workspace.notices.filter((notice) => notice.read === false).length}</dd></div>
        </dl></div>
      </section>
      <section className="panel"><SectionHeading title="Payment history" description="Only payments recorded against your account are shown." />
        <div className="table-wrap"><table className="data-table payment-history-table"><thead><tr><th>Month</th><th>Amount paid</th><th>Status</th></tr></thead>
          <tbody>{monthlyPayments.map((payment) => <tr key={payment.month}><td>{new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' }).format(new Date(`${payment.month}-01T00:00:00`))}</td><td><strong>{currency.format(payment.amount)}</strong></td><td><span className="status-badge active">{payment.status}</span></td></tr>)}</tbody>
        </table>{monthlyPayments.length === 0 && <span className="muted">Your payment history will appear here after a payment is recorded.</span>}</div>
      </section>
      <section className="panel"><SectionHeading title="Unit" /><div className="unit-summary"><Home size={22} /><div><strong>{property?.name} · {unit?.name}</strong><span>{property?.location}</span></div></div></section>
    </div>}
    {view === 'lease' && <LeaseView workspace={workspace} locked={workspace.access.locked} onAction={onAction} readOnly />}
    {view === 'payments' && <FinanceView workspace={workspace} locked={workspace.access.locked} onAction={onAction} onDownload={onDownload} onRefresh={onRefresh} />}
    {view === 'maintenance' && <OperationsView workspace={workspace} locked={workspace.access.locked} onAction={onAction} mode="maintenance" />}
    {view === 'notices' && <OperationsView workspace={workspace} locked={workspace.access.locked} onAction={onAction} mode="notices" />}
  </DashboardShell>
}
