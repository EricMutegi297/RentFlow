import { useMemo, useState } from 'react'
import { Download, Droplets, FileText, Smartphone, Trash2, WalletCards } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { currency, shortDate } from '../../services/format'
import { apiRequest } from '../../services/api'
import type { DownloadAction, PaymentCategory, Workspace, WorkspaceAction } from '../../types'

const month = new Date().toISOString().slice(0, 7)

export function FinanceView({ workspace, locked, onAction, onDownload }: { workspace: Workspace; locked: boolean; onAction: WorkspaceAction; onDownload: DownloadAction }) {
  const tenantUser = workspace.currentUser.role === 'tenant'
  const activeTenants = workspace.tenants.filter((tenant) => tenant.status !== 'vacated')
  const defaultTenant = tenantUser ? workspace.currentUser.id : activeTenants[0]?.id || ''
  const [payForOtherTenant, setPayForOtherTenant] = useState(false)
  const [payees, setPayees] = useState<{ id: string; fullName: string; amountDue: number }[]>([])
  const [paymentMode, setPaymentMode] = useState<'manual' | 'mpesa'>(tenantUser ? 'mpesa' : 'manual')
  const [payment, setPayment] = useState({ tenantId: defaultTenant, amount: '', category: 'rent' as PaymentCategory, method: 'Bank transfer', reference: '', phone: '' })
  const [water, setWater] = useState({ tenantId: defaultTenant, month, currentReading: '', previousReading: '', rate: '' })
  const [garbage, setGarbage] = useState({ tenantId: defaultTenant, month, amount: '' })
  const selectedTenant = useMemo(() => activeTenants.find((tenant) => tenant.id === payment.tenantId), [activeTenants, payment.tenantId])
  const selectedPayee = payees.find((tenant) => tenant.id === payment.tenantId)
  const totalArrears = payForOtherTenant
    ? Number(selectedPayee?.amountDue || 0)
    : selectedTenant ? Math.max(0, Number(selectedTenant.balance || 0) + Number(selectedTenant.depositBalance || 0) + Number(selectedTenant.waterBalance || 0) + Number(selectedTenant.garbageBalance || 0)) : 0
  const [preview, setPreview] = useState<{ tenantName: string; firstBilling: boolean; lines: { label: string; amount: number }[]; total: number } | null>(null)

  const submitPayment = async () => {
    const path = paymentMode === 'mpesa' ? '/payments/mpesa' : '/payments'
    const body = paymentMode === 'mpesa'
      ? { tenantId: payment.tenantId, amount: tenantUser ? String(totalArrears) : payment.amount, ...(tenantUser ? {} : { category: payment.category }), phone: payment.phone }
      : { tenantId: payment.tenantId, amount: payment.amount, category: payment.category, method: payment.method, reference: payment.reference }
    if (await onAction(path, body)) setPayment({ ...payment, amount: '', reference: '' })
  }

  const loadPreview = async () => {
    if (!payment.tenantId) return
    const result = await apiRequest<{ invoice: typeof preview }>(`/landlords/${workspace.landlord.id}/invoice-preview?tenantId=${encodeURIComponent(payment.tenantId)}`)
    setPreview(result.invoice)
  }

  const enablePayForOtherTenant = async () => {
    if (!tenantUser) return
    if (!payForOtherTenant) {
      const result = await apiRequest<{ tenants: { id: string; fullName: string; amountDue: number }[] }>('/landlords/' + workspace.landlord.id + '/payment-tenants')
      setPayees(result.tenants)
    } else {
      setPayment({ ...payment, tenantId: workspace.currentUser.id })
      setPreview(null)
    }
    setPayForOtherTenant(!payForOtherTenant)
  }

  return <div className="page-stack">
    <section className="metrics-grid compact">
      <div className="metric"><span>Collected this month</span><strong>{currency.format(workspace.summary.monthlyCollection)}</strong></div>
      <div className="metric"><span>Rent outstanding</span><strong>{currency.format(workspace.summary.arrears)}</strong></div>
      <div className="metric"><span>Water outstanding</span><strong>{currency.format(workspace.summary.waterOutstanding)}</strong></div>
      <div className="metric"><span>Garbage outstanding</span><strong>{currency.format(workspace.summary.garbageOutstanding)}</strong></div>
      <div className="metric"><span>Deposit outstanding</span><strong>{currency.format(activeTenants.reduce((sum, tenant) => sum + Number(tenant.depositBalance || 0), 0))}</strong></div>
    </section>

    <section className="panel form-panel">
      <SectionHeading title={tenantUser ? 'Make a payment' : 'Record payment'} description={workspace.paymentProvider.mode === 'simulation' ? 'M-Pesa is currently running in simulation mode.' : 'Live payments are processed through Safaricom Daraja.'} />
      {tenantUser && <div className="form-actions"><button className="pay-for-button" onClick={() => void enablePayForOtherTenant()}>{payForOtherTenant ? 'Pay my own bill' : 'Pay for another tenant'}</button></div>}
      {!tenantUser && <div className="segmented-control inline"><button className={paymentMode === 'manual' ? 'active' : ''} onClick={() => setPaymentMode('manual')}>Manual entry</button><button className={paymentMode === 'mpesa' ? 'active' : ''} onClick={() => setPaymentMode('mpesa')}>M-Pesa STK</button></div>}
      <div className="form-grid four-columns">
        {tenantUser && payForOtherTenant && <label><span>Tenant to pay for</span><select value={payment.tenantId} onChange={(event) => { setPayment({ ...payment, tenantId: event.target.value }); setPreview(null) }}><option value="">Select tenant</option>{payees.filter((tenant) => tenant.id !== workspace.currentUser.id).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>}
        {!tenantUser && <label><span>Tenant</span><select value={payment.tenantId} onChange={(event) => setPayment({ ...payment, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>}
        {!tenantUser && <><label><span>Charge</span><select value={payment.category} onChange={(event) => setPayment({ ...payment, category: event.target.value as PaymentCategory })}><option value="rent">Rent</option><option value="deposit">Deposit</option><option value="water">Water</option><option value="garbage">Garbage collection</option></select></label><label><span>Amount</span><input type="number" min="1" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value })} /></label></>}
        {paymentMode === 'mpesa' ? <label><span>M-Pesa phone</span><input placeholder="0712 345 678" value={payment.phone} onChange={(event) => setPayment({ ...payment, phone: event.target.value })} /></label> : <><label><span>Method</span><select value={payment.method} onChange={(event) => setPayment({ ...payment, method: event.target.value })}><option>Bank transfer</option><option>Cash</option><option>M-Pesa manual</option><option>Cheque</option></select></label><label><span>Reference</span><input value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} /></label></>}
      </div>
      {selectedTenant && <p className="form-context">Arrears: Rent {currency.format(selectedTenant.balance)} · Deposit {currency.format(selectedTenant.depositBalance)} · Water {currency.format(selectedTenant.waterBalance)} · Garbage {currency.format(selectedTenant.garbageBalance)} · <strong>Total due {currency.format(totalArrears)}</strong></p>}
      {tenantUser && <div className="form-actions"><button className="preview-invoice-button" disabled={!payment.tenantId} onClick={() => void loadPreview()}><FileText size={17} /> Preview invoice</button></div>}
      {preview && <div className="invoice-preview"><strong>Invoice preview for {preview.tenantName}</strong>{preview.firstBilling && <p className="form-context">First billing: water charge exempt.</p>} {preview.lines.map((line) => <div className="compact-row" key={line.label}><span>{line.label}</span><strong>{currency.format(line.amount)}</strong></div>)}<div className="compact-row"><strong>Total due</strong><strong>{currency.format(preview.total)}</strong></div></div>}
      <div className="form-actions"><button className="primary-button" disabled={locked || !payment.tenantId || (tenantUser ? totalArrears <= 0 : !payment.amount)} onClick={() => void submitPayment()}>{paymentMode === 'mpesa' ? <Smartphone size={17} /> : <WalletCards size={17} />} {paymentMode === 'mpesa' ? `Pay total ${currency.format(tenantUser ? totalArrears : Number(payment.amount || 0))}` : 'Record and issue receipt'}</button></div>
    </section>

    {!tenantUser && <section className="split-grid">
      <div className="panel form-panel"><SectionHeading title="Meter-based water bill" description="Consumption is calculated from the previous and current meter readings." /><div className="form-grid two-columns">
        <label><span>Tenant</span><select value={water.tenantId} onChange={(event) => setWater({ ...water, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>
        <label><span>Billing month</span><input type="month" value={water.month} onChange={(event) => setWater({ ...water, month: event.target.value })} /></label>
        <label><span>Previous meter reading</span><input type="number" min="0" value={water.previousReading} onChange={(event) => setWater({ ...water, previousReading: event.target.value })} required /></label>
        <label><span>Current reading</span><input type="number" min="0" value={water.currentReading} onChange={(event) => setWater({ ...water, currentReading: event.target.value })} /></label>
        <label><span>Rate override (optional)</span><input type="number" min="1" value={water.rate} onChange={(event) => setWater({ ...water, rate: event.target.value })} /></label>
      </div><div className="form-actions"><button className="secondary-button" disabled={locked || !water.tenantId || !water.previousReading || !water.currentReading} onClick={() => void onAction('/water-readings', { ...water, rate: water.rate || undefined })}><Droplets size={17} /> Calculate and bill</button></div></div>
      <div className="panel form-panel"><SectionHeading title="Garbage collection fee" description="Optional fixed monthly charge. The unit default is used when amount is blank." /><div className="form-grid two-columns">
        <label><span>Tenant</span><select value={garbage.tenantId} onChange={(event) => setGarbage({ ...garbage, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>
        <label><span>Billing month</span><input type="month" value={garbage.month} onChange={(event) => setGarbage({ ...garbage, month: event.target.value })} /></label>
        <label><span>Amount override (optional)</span><input type="number" min="1" value={garbage.amount} onChange={(event) => setGarbage({ ...garbage, amount: event.target.value })} /></label>
      </div><div className="form-actions"><button className="secondary-button" disabled={locked || !garbage.tenantId} onClick={() => void onAction('/garbage-bills', { ...garbage, amount: garbage.amount || undefined })}><Trash2 size={17} /> Post garbage fee</button></div></div>
    </section>}

    <section className="panel"><SectionHeading title="Payment ledger" description="Every completed payment has a downloadable receipt." />
      {workspace.payments.length === 0 ? <EmptyState><FileText size={28} /><strong>No payments recorded</strong></EmptyState> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Tenant</th><th>Charge</th><th>Method</th><th>Reference</th><th>Amount</th><th>Receipt</th></tr></thead><tbody>{workspace.payments.map((item) => <tr key={item.id}><td>{shortDate(item.createdAt)}</td><td>{workspace.tenants.find((tenant) => tenant.id === item.tenantId)?.fullName || 'Tenant'}</td><td><span className="category-label">{item.category}</span></td><td>{item.method}</td><td>{item.reference}</td><td><strong>{currency.format(item.amount)}</strong></td><td><button className="icon-button" title="Download receipt" onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/payments/${item.id}/receipt`, `${item.receiptNumber}.pdf`)}><Download size={17} /></button></td></tr>)}</tbody></table></div>}
    </section>

    <section className="split-grid">
      <div className="panel"><SectionHeading title="Water bills" /><div className="compact-list">{workspace.waterBills.slice(0, 8).map((bill) => <div className="compact-row" key={bill.id}><div><strong>{bill.month}</strong><span>{bill.consumption != null ? `${bill.consumption} units at ${currency.format(bill.rate || 0)}` : 'Manual bill'}</span></div><div><strong>{currency.format(bill.amount)}</strong><span className={`status-badge ${bill.status}`}>{bill.status}</span></div></div>)}{workspace.waterBills.length === 0 && <span className="muted">No water bills.</span>}</div></div>
      <div className="panel"><SectionHeading title="Garbage bills" /><div className="compact-list">{workspace.garbageBills.slice(0, 8).map((bill) => <div className="compact-row" key={bill.id}><div><strong>{bill.month}</strong><span>Optional service charge</span></div><div><strong>{currency.format(bill.amount)}</strong><span className={`status-badge ${bill.status}`}>{bill.status}</span></div></div>)}{workspace.garbageBills.length === 0 && <span className="muted">No garbage fees billed.</span>}</div></div>
    </section>
  </div>
}
