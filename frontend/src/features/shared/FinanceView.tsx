import { useEffect, useMemo, useState } from 'react'
import { Download, Droplets, FileText, Smartphone, Trash2, WalletCards } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../layouts/DashboardShell'
import { currency, shortDate } from '../../services/format'
import { apiRequest } from '../../services/api'
import type { DownloadAction, PaymentCategory, Workspace, WorkspaceAction } from '../../types'

const month = new Date().toISOString().slice(0, 7)

export function FinanceView({ workspace, locked, onAction, onDownload, onRefresh }: { workspace: Workspace; locked: boolean; onAction: WorkspaceAction; onDownload: DownloadAction; onRefresh: () => void }) {
  const tenantUser = workspace.currentUser.role === 'tenant'
  const activeTenants = workspace.tenants.filter((tenant) => tenant.status !== 'vacated')
  const defaultTenant = tenantUser ? workspace.currentUser.id : activeTenants[0]?.id || ''
  const [payForOtherTenant, setPayForOtherTenant] = useState(false)
  const [payees, setPayees] = useState<{ id: string; fullName: string; amountDue: number }[]>([])
  const [paymentMode, setPaymentMode] = useState<'manual' | 'mpesa' | 'card'>(tenantUser
    ? workspace.paymentMethods.mpesa ? 'mpesa' : 'card'
    : 'manual')
  const [cardCheckoutLoading, setCardCheckoutLoading] = useState(false)
  const [cardCheckoutError, setCardCheckoutError] = useState('')
  const [payment, setPayment] = useState({ tenantId: defaultTenant, amount: '', category: 'rent' as PaymentCategory, method: 'Bank transfer', reference: '', phone: '' })
  const [water, setWater] = useState({ tenantId: defaultTenant, month, currentReading: '', previousReading: '' })
  const [garbage, setGarbage] = useState({ tenantId: defaultTenant, month })
  const [invoice, setInvoice] = useState({ tenantId: defaultTenant, month, dueDate: `${month}-05` })
  const [receiptWatch, setReceiptWatch] = useState<{ knownPaymentIds: string[]; tenantId: string } | null>(null)
  const [receiptPrompt, setReceiptPrompt] = useState<Workspace['payments'][number] | null>(null)
  const [awaitingMpesaConfirmation, setAwaitingMpesaConfirmation] = useState(false)
  const [receiptCheckError, setReceiptCheckError] = useState('')
  const selectedTenant = useMemo(() => activeTenants.find((tenant) => tenant.id === payment.tenantId), [activeTenants, payment.tenantId])
  const selectedPayee = payees.find((tenant) => tenant.id === payment.tenantId)
  const totalArrears = payForOtherTenant
    ? Number(selectedPayee?.amountDue || 0)
    : selectedTenant ? Math.max(0, Number(selectedTenant.balance || 0) + Number(selectedTenant.depositBalance || 0) + Number(selectedTenant.agreementFeeBalance || 0) + Number(selectedTenant.waterBalance || 0) + Number(selectedTenant.garbageBalance || 0)) : 0
  const [preview, setPreview] = useState<{ tenantName: string; firstBilling: boolean; lines: { label: string; amount: number }[]; total: number } | null>(null)

  const submitPayment = async () => {
    if (paymentMode === 'card') {
      setCardCheckoutLoading(true)
      setCardCheckoutError('')
      try {
        const result = await apiRequest<{ checkoutUrl: string }>(`/landlords/${workspace.landlord.id}/payments/card`, {
          method: 'POST',
          body: JSON.stringify({
            tenantId: payment.tenantId,
            amount: tenantUser ? totalArrears : payment.amount,
            ...(tenantUser ? {} : { category: payment.category })
          })
        })
        window.location.assign(result.checkoutUrl)
      } catch (error) {
        setCardCheckoutError(error instanceof Error ? error.message : 'Could not open secure card checkout.')
      } finally {
        setCardCheckoutLoading(false)
      }
      return
    }
    const path = paymentMode === 'mpesa' ? '/payments/mpesa' : '/payments'
    const body = paymentMode === 'mpesa'
      ? { tenantId: payment.tenantId, amount: tenantUser ? String(totalArrears) : payment.amount, ...(tenantUser ? {} : { category: payment.category }), phone: payment.phone }
      : { tenantId: payment.tenantId, amount: payment.amount, category: payment.category, method: payment.method, reference: payment.reference }
    const knownPaymentIds = workspace.payments.map((item) => item.id)
    if (await onAction(path, body)) {
      setPayment({ ...payment, amount: '', reference: '' })
      if (paymentMode === 'mpesa' && (!tenantUser || !payForOtherTenant)) {
        setAwaitingMpesaConfirmation(true)
        setReceiptWatch({ knownPaymentIds, tenantId: payment.tenantId })
      }
    }
  }

  useEffect(() => {
    if (!receiptWatch) return
    let active = true
    let checking = false
    const knownPaymentIds = new Set(receiptWatch.knownPaymentIds)
    const checkForCompletedPayment = async () => {
      if (checking) return
      checking = true
      try {
        const result = await apiRequest<{ workspace: Workspace }>('/auth/me')
        if (!active) return
        setReceiptCheckError('')
        const completedPayment = result.workspace.payments
          .filter((item) => item.tenantId === receiptWatch.tenantId)
          .filter((item) => !knownPaymentIds.has(item.id))
          .filter((item) => (item.status || 'completed') === 'completed')
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
        if (completedPayment) {
          setReceiptPrompt(completedPayment)
          setReceiptWatch(null)
          setAwaitingMpesaConfirmation(false)
          onRefresh()
        }
      } catch (error) {
        if (active) setReceiptCheckError(error instanceof Error ? error.message : 'Could not check payment status.')
      } finally {
        checking = false
      }
    }
    void checkForCompletedPayment()
    const interval = window.setInterval(() => void checkForCompletedPayment(), 3000)
    const timeout = window.setTimeout(() => {
      if (active) {
        setReceiptWatch(null)
        setAwaitingMpesaConfirmation(false)
        setReceiptCheckError('')
      }
    }, 5 * 60 * 1000)
    return () => {
      active = false
      window.clearInterval(interval)
      window.clearTimeout(timeout)
    }
  }, [onRefresh, receiptWatch])

  const loadPreview = async () => {
    if (!payment.tenantId) return
    const result = await apiRequest<{ invoice: typeof preview }>(`/landlords/${workspace.landlord.id}/invoice-preview?tenantId=${encodeURIComponent(payment.tenantId)}`)
    setPreview(result.invoice)
  }

  const issueInvoice = async () => {
    if (!invoice.tenantId) return
    if (await onAction('/invoices', invoice)) {
      setInvoice({ ...invoice, tenantId: invoice.tenantId })
    }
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
    {receiptPrompt && <div className="modal-backdrop" role="presentation">
      <section className="decision-dialog receipt-prompt" role="dialog" aria-modal="true" aria-labelledby="receipt-prompt-title">
        <div className="dialog-icon"><FileText size={21} /></div>
        <div>
          <h2 id="receipt-prompt-title">Payment completed</h2>
          <p>Your payment of {currency.format(receiptPrompt.amount)} was successful. Would you like to download the receipt now? You can download it later from your payment history.</p>
        </div>
        <div className="dialog-actions">
          <button className="secondary-button" onClick={() => setReceiptPrompt(null)}>Later</button>
          <button className="primary-button" onClick={() => {
            void onDownload(`/landlords/${workspace.landlord.id}/payments/${receiptPrompt.id}/receipt`, `${receiptPrompt.receiptNumber}.pdf`)
            setReceiptPrompt(null)
          }}><Download size={17} /> Download receipt</button>
        </div>
      </section>
    </div>}
    <section className="metrics-grid compact">
      <div className="metric"><span>Collected this month</span><strong>{currency.format(workspace.summary.monthlyCollection)}</strong></div>
      <div className="metric"><span>Rent outstanding</span><strong>{currency.format(workspace.summary.rentOutstanding)}</strong></div>
      <div className="metric"><span>Water outstanding</span><strong>{currency.format(workspace.summary.waterOutstanding)}</strong></div>
      <div className="metric"><span>Garbage outstanding</span><strong>{currency.format(workspace.summary.garbageOutstanding)}</strong></div>
      <div className="metric"><span>Deposit outstanding</span><strong>{currency.format(activeTenants.reduce((sum, tenant) => sum + Number(tenant.depositBalance || 0), 0))}</strong></div>
      <div className="metric"><span>Agreement fees outstanding</span><strong>{currency.format(activeTenants.reduce((sum, tenant) => sum + Number(tenant.agreementFeeBalance || 0), 0))}</strong></div>
    </section>

    <section className="panel form-panel">
      <SectionHeading title={tenantUser ? 'Make a payment' : 'Record payment'} description={workspace.paymentProvider.mode === 'simulation' ? 'M-Pesa is currently running in simulation mode.' : 'Live payments are processed through Safaricom Daraja.'} />
      {awaitingMpesaConfirmation && <p className="agreement-reminder" role="status">M-Pesa request sent. Waiting for payment confirmation. You can download the receipt later from your payment history.{receiptCheckError && ` Payment status check: ${receiptCheckError}`}</p>}
      {cardCheckoutError && <p className="form-error" role="alert">{cardCheckoutError}</p>}
      {tenantUser && <div className="form-actions"><button className="pay-for-button" onClick={() => void enablePayForOtherTenant()}>{payForOtherTenant ? 'Pay my own bill' : 'Pay for another tenant'}</button></div>}
      {tenantUser
        ? <div className="segmented-control inline" aria-label="Choose payment method">
          {workspace.paymentMethods.mpesa && <button className={paymentMode === 'mpesa' ? 'active' : ''} onClick={() => setPaymentMode('mpesa')}>M-Pesa</button>}
          {workspace.paymentMethods.card && <button className={paymentMode === 'card' ? 'active' : ''} onClick={() => setPaymentMode('card')}>Bank card</button>}
        </div>
        : <div className="segmented-control inline" aria-label="Choose payment method">
          <button className={paymentMode === 'manual' ? 'active' : ''} onClick={() => setPaymentMode('manual')}>Manual entry</button>
          {workspace.paymentMethods.mpesa && <button className={paymentMode === 'mpesa' ? 'active' : ''} onClick={() => setPaymentMode('mpesa')}>M-Pesa STK</button>}
          {workspace.paymentMethods.card && <button className={paymentMode === 'card' ? 'active' : ''} onClick={() => setPaymentMode('card')}>Bank card</button>}
        </div>}
      {!tenantUser && paymentMode === 'manual' && <p className="form-context">For M-Pesa paid directly to the Till or Paybill without an STK prompt, verify the receipt, choose “M-Pesa manual,” and enter its receipt code as the reference. Direct payments are not automatically matched by this system.</p>}
      {tenantUser && !workspace.paymentMethods.mpesa && !workspace.paymentMethods.card && <p className="form-context">Your landlord has not enabled an online payment method yet. Please contact them for payment instructions.</p>}
      <div className="form-grid four-columns">
        {tenantUser && payForOtherTenant && <label><span>Tenant to pay for</span><select value={payment.tenantId} onChange={(event) => { setPayment({ ...payment, tenantId: event.target.value }); setPreview(null) }}><option value="">Select tenant</option>{payees.filter((tenant) => tenant.id !== workspace.currentUser.id).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>}
        {!tenantUser && <label><span>Tenant</span><select value={payment.tenantId} onChange={(event) => setPayment({ ...payment, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>}
        {!tenantUser && <><label><span>Charge</span><select value={payment.category} onChange={(event) => setPayment({ ...payment, category: event.target.value as PaymentCategory })}><option value="rent">Rent</option><option value="deposit">Deposit</option><option value="agreement">Agreement fee</option><option value="water">Water</option><option value="garbage">Garbage collection</option></select></label><label><span>Amount</span><input type="number" min="1" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value })} /></label></>}
        {paymentMode === 'mpesa'
          ? <label><span>M-Pesa phone</span><input placeholder="0712 345 678" value={payment.phone} onChange={(event) => setPayment({ ...payment, phone: event.target.value })} /></label>
          : paymentMode === 'manual' && <><label><span>Method</span><select value={payment.method} onChange={(event) => setPayment({ ...payment, method: event.target.value })}><option>Bank transfer</option><option>Cash</option><option>M-Pesa manual</option><option>Cheque</option></select></label><label><span>Reference</span><input value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} /></label></>}
      </div>
      {selectedTenant && <p className="form-context">Arrears: Rent {currency.format(selectedTenant.balance)} · Deposit {currency.format(selectedTenant.depositBalance)} · Agreement {currency.format(selectedTenant.agreementFeeBalance || 0)} · Water {currency.format(selectedTenant.waterBalance)} · Garbage {currency.format(selectedTenant.garbageBalance)} · <strong>Total due {currency.format(totalArrears)}</strong></p>}
      {selectedTenant?.unsettledRentMonths && selectedTenant.unsettledRentMonths.length > 0 && <div className="invoice-preview"><strong>Unsettled rent by month</strong><p className="form-context">Calculated using the current monthly rent for each month shown.</p>{selectedTenant.unsettledRentMonths.map((item) => <div className="compact-row" key={item.month}><span>{new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(`${item.month}-01T12:00:00`))}</span><strong>{currency.format(item.amount)}</strong></div>)}</div>}
      {tenantUser && <div className="form-actions"><button className="preview-invoice-button" disabled={!payment.tenantId} onClick={() => void loadPreview()}><FileText size={17} /> Preview invoice</button></div>}
      {preview && <div className="invoice-preview"><strong>Invoice preview for {preview.tenantName}</strong>{preview.firstBilling && <p className="form-context">First billing: water charge exempt.</p>} {preview.lines.map((line) => <div className="compact-row" key={line.label}><span>{line.label}</span><strong>{currency.format(line.amount)}</strong></div>)}<div className="compact-row"><strong>Total due</strong><strong>{currency.format(preview.total)}</strong></div></div>}
      <div className="form-actions"><button className="primary-button" disabled={locked || cardCheckoutLoading || !payment.tenantId || (tenantUser ? totalArrears <= 0 : !payment.amount) || (tenantUser && !workspace.paymentMethods.mpesa && !workspace.paymentMethods.card)} onClick={() => void submitPayment()}>{paymentMode === 'mpesa' ? <Smartphone size={17} /> : <WalletCards size={17} />} {paymentMode === 'manual' ? 'Record and issue receipt' : paymentMode === 'card' ? `Continue to card checkout · ${currency.format(tenantUser ? totalArrears : Number(payment.amount || 0))}` : `Pay total ${currency.format(tenantUser ? totalArrears : Number(payment.amount || 0))}`}</button></div>
    </section>

    {!tenantUser && <section className="split-grid">
      <div className="panel form-panel"><SectionHeading title="Meter-based water bill" description="Consumption is calculated from the previous and current meter readings." /><div className="form-grid two-columns">
        <label><span>Tenant</span><select value={water.tenantId} onChange={(event) => setWater({ ...water, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>
        <label><span>Billing month</span><input type="month" value={water.month} onChange={(event) => setWater({ ...water, month: event.target.value })} /></label>
        <label><span>Previous meter reading</span><input type="number" min="0" value={water.previousReading} onChange={(event) => setWater({ ...water, previousReading: event.target.value })} required /></label>
        <label><span>Current reading</span><input type="number" min="0" value={water.currentReading} onChange={(event) => setWater({ ...water, currentReading: event.target.value })} /></label>
      </div><div className="form-actions"><button className="secondary-button" disabled={locked || !water.tenantId || !water.previousReading || !water.currentReading} onClick={() => void onAction('/water-readings', water)}><Droplets size={17} /> Calculate and bill</button></div></div>
      <div className="panel form-panel"><SectionHeading title="Garbage collection fee" description="Optional fixed monthly charge. The unit default is used when amount is blank." /><div className="form-grid two-columns">
        <label><span>Tenant</span><select value={garbage.tenantId} onChange={(event) => setGarbage({ ...garbage, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>
        <label><span>Billing month</span><input type="month" value={garbage.month} onChange={(event) => setGarbage({ ...garbage, month: event.target.value })} /></label>
      </div><div className="form-actions"><button className="secondary-button" disabled={locked || !garbage.tenantId} onClick={() => void onAction('/garbage-bills', garbage)}><Trash2 size={17} /> Post garbage fee</button></div></div>
    </section>}

    {!tenantUser && <section className="panel form-panel"><SectionHeading title="Issue tenant invoice" description="Create an invoice for rent, water bills posted for that month, and the configured garbage fee. Move-in invoices also include deposit and agreement charges." /><div className="form-grid three-columns">
      <label><span>Tenant</span><select value={invoice.tenantId} onChange={(event) => setInvoice({ ...invoice, tenantId: event.target.value })}><option value="">Select tenant</option>{activeTenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>)}</select></label>
      <label><span>Billing month</span><input type="month" value={invoice.month} onChange={(event) => setInvoice({ ...invoice, month: event.target.value, dueDate: `${event.target.value}-05` })} /></label>
      <label><span>Due date</span><input type="date" value={invoice.dueDate} onChange={(event) => setInvoice({ ...invoice, dueDate: event.target.value })} /></label>
    </div><div className="form-actions"><button className="secondary-button" disabled={locked || !invoice.tenantId} onClick={() => void issueInvoice()}><FileText size={17} /> Issue invoice</button></div></section>}

    <section className="panel"><SectionHeading title="Payment ledger" description="Every completed payment has a downloadable receipt." />
      {workspace.payments.length === 0 ? <EmptyState><FileText size={28} /><strong>No payments recorded</strong></EmptyState> : <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Tenant</th><th>Charge</th><th>Method</th><th>Reference</th><th>Status</th><th>Amount</th><th>Receipt</th></tr></thead><tbody>{workspace.payments.map((item) => {
        const completed = (item.status || 'completed') === 'completed'
        return <tr key={item.id}><td>{shortDate(item.createdAt)}</td><td>{workspace.tenants.find((tenant) => tenant.id === item.tenantId)?.fullName || 'Tenant'}</td><td><span className="category-label">{item.category === 'agreement' ? 'Agreement fee' : item.category}</span></td><td>{item.method}</td><td>{item.reference || '—'}</td><td><span className={`status-badge ${item.status || 'completed'}`}>{item.status || 'completed'}</span></td><td><strong>{currency.format(item.amount)}</strong></td><td>{completed ? <button className="icon-button" title="Download receipt" aria-label={`Download receipt ${item.receiptNumber}`} onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/payments/${item.id}/receipt`, `${item.receiptNumber}.pdf`)}><Download size={17} /></button> : <span className="muted">Available after payment</span>}</td></tr>
      })}</tbody></table></div>}
    </section>

    <section className="split-grid">
      <div className="panel"><SectionHeading title={tenantUser ? 'My invoices' : 'Tenant invoices'} description={tenantUser ? 'View and download your issued invoices, including outstanding balances.' : 'Monthly charges are grouped into invoices for clearer billing.'} />
        {workspace.tenantInvoices.length === 0 ? <EmptyState><FileText size={28} /><strong>No invoices issued</strong></EmptyState> : <div className="compact-list">{workspace.tenantInvoices.slice(0, 10).map((invoice) => <div className="compact-row" key={invoice.id}><div><strong>{invoice.number}</strong><span>{invoice.month} · Due {shortDate(invoice.dueDate)} · Balance {currency.format(invoice.balanceDue ?? Math.max(0, invoice.total - Number(invoice.amountPaid || 0)))}</span></div><div><strong>{currency.format(invoice.total)}</strong><div className="inline-actions"><span className={`status-badge ${invoice.status}`}>{invoice.status}</span><button className="icon-button" title="Download invoice" aria-label={`Download invoice ${invoice.number}`} onClick={() => void onDownload(`/landlords/${workspace.landlord.id}/invoices/${invoice.id}/pdf`, `${invoice.number}.pdf`)}><Download size={17} /></button></div></div></div>)}</div>}
      </div>
      <div className="panel"><SectionHeading title={tenantUser ? 'My account ledger' : 'Account ledger'} description="Balance is calculated from posted charges and credits." />
        {workspace.ledgerEntries.length === 0 ? <EmptyState><WalletCards size={28} /><strong>No ledger entries</strong></EmptyState> : <div className="compact-list">{workspace.ledgerEntries.slice(0, 10).map((entry) => <div className="compact-row" key={entry.id}><div><strong>{entry.description}</strong><span>{shortDate(entry.occurredAt)} · {entry.category}</span></div><strong className={entry.credit > 0 ? 'text-success' : ''}>{entry.credit > 0 ? '-' : '+'}{currency.format(entry.credit > 0 ? entry.credit : entry.debit)}</strong></div>)}</div>}
      </div>
    </section>

    <section className="split-grid">
      <div className="panel"><SectionHeading title="Water bills" /><div className="compact-list">{workspace.waterBills.slice(0, 8).map((bill) => <div className="compact-row" key={bill.id}><div><strong>{bill.month}</strong><span>{bill.consumption != null ? `${bill.consumption} units at ${currency.format(bill.rate || 0)}` : 'Manual bill'}</span></div><div><strong>{currency.format(bill.amount)}</strong><span className={`status-badge ${bill.status}`}>{bill.status}</span></div></div>)}{workspace.waterBills.length === 0 && <span className="muted">No water bills.</span>}</div></div>
      <div className="panel"><SectionHeading title="Garbage bills" /><div className="compact-list">{workspace.garbageBills.slice(0, 8).map((bill) => <div className="compact-row" key={bill.id}><div><strong>{bill.month}</strong><span>Optional service charge</span></div><div><strong>{currency.format(bill.amount)}</strong><span className={`status-badge ${bill.status}`}>{bill.status}</span></div></div>)}{workspace.garbageBills.length === 0 && <span className="muted">No garbage fees billed.</span>}</div></div>
    </section>
  </div>
}
