import { useState } from 'react'
import { Building2, CheckCircle2, LockKeyhole, LogOut, RefreshCw, Smartphone } from 'lucide-react'
import type { Workspace, WorkspaceAction } from '../../types'
import { currency } from '../../services/format'

export function SubscriptionRequired({
  workspace,
  loading,
  onAction,
  onRefresh,
  onLogout,
}: {
  workspace: Workspace
  loading: boolean
  onAction: WorkspaceAction
  onRefresh: () => void
  onLogout: () => void
}) {
  const [phone, setPhone] = useState('')
  const [planId, setPlanId] = useState<Workspace['plans'][number]['id']>('monthly')
  const plan = workspace.plans.find((item) => item.id === planId) || workspace.plans[0]
  const canPay = ['landlord', 'co_owner', 'caretaker'].includes(workspace.currentUser.role)
  const periodEnded = workspace.landlord.subscriptionEndsAt || workspace.landlord.trialEndsAt
  const endedDescription = workspace.landlord.subscriptionEndsAt
    ? `Your subscription ended${periodEnded ? ` on ${new Intl.DateTimeFormat('en-KE', { dateStyle: 'long' }).format(new Date(periodEnded))}` : ''}. Complete payment to restore dashboard access.`
    : `Your free trial has ended${periodEnded ? ` on ${new Intl.DateTimeFormat('en-KE', { dateStyle: 'long' }).format(new Date(periodEnded))}` : ''}. Choose a plan and complete payment to restore dashboard access.`
  const previousMonth = new Date()
  previousMonth.setMonth(previousMonth.getMonth() - 1)
  const previousMonthLabel = new Intl.DateTimeFormat('en-KE', { month: 'long', year: 'numeric' }).format(previousMonth)

  return (
    <main className="subscription-required-page">
      <section className="subscription-required-card" aria-labelledby="subscription-required-title">
        <div className="subscription-lock-icon"><LockKeyhole size={27} /></div>
        <h1 id="subscription-required-title">{canPay ? 'Subscription Payment Required' : 'Dashboard Temporarily Unavailable'}</h1>
        <p className="subscription-required-copy">
          {canPay
            ? endedDescription
            : 'This dashboard is unavailable because the property subscription has expired. Please contact your landlord or property manager to restore access and continue enjoying the services.'}
        </p>

        {canPay && workspace.subscriptionPayment && (
          <div className="subscription-facts">
            <div className="subscription-fact">
              <span>Account number</span>
              <strong>{workspace.subscriptionPayment.accountNumber}</strong>
            </div>
            <div className="subscription-fact">
              <span>Country</span>
              <strong>KE</strong>
            </div>
            <div className="subscription-fact subscription-amount">
              <span>Amount due · {plan.label}</span>
              <strong>{currency.format(plan.amount)}</strong>
            </div>
            <div className="subscription-fact">
              <span>{previousMonthLabel} rent collected</span>
              <strong>{currency.format(workspace.subscriptionPayment.lastMonthRentCollected)}</strong>
            </div>
          </div>
        )}

        {canPay && workspace.subscriptionPayment?.shortcode && (
          <div className="subscription-paybill">
            {workspace.subscriptionPayment.transactionType === 'CustomerBuyGoodsOnline' ? (
              <>
                <span>Buy Goods Till number</span>
                <strong>{workspace.subscriptionPayment.tillNumber || 'Till number not configured'}</strong>
                <small>Store number / Daraja short code: {workspace.subscriptionPayment.shortcode}</small>
              </>
            ) : (
              <>
                <span>Paybill number</span>
                <strong>{workspace.subscriptionPayment.shortcode}</strong>
                <small>Use the account number above as the account reference.</small>
              </>
            )}
            {workspace.subscriptionPayment.environment === 'sandbox' && (
              <small className="subscription-sandbox-note">Sandbox payment details are for testing and cannot receive real payments.</small>
            )}
          </div>
        )}

        {canPay ? (
          <form
            className="subscription-payment-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (!loading && plan) void onAction('/subscribe', { plan: plan.id, phone })
            }}
          >
            <h2><Smartphone size={19} /> Pay via M-Pesa</h2>
            <label>
              M-Pesa phone number
              <input
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="0712345678"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                required
              />
            </label>
            <label>
              Subscription plan
              <select value={planId} onChange={(event) => setPlanId(event.target.value as typeof planId)}>
                {workspace.plans.map((item) => (
                  <option value={item.id} key={item.id}>{item.label} · {currency.format(item.amount)} · {item.durationDays} days</option>
                ))}
              </select>
            </label>
            {workspace.subscriptionPayment?.stkPushAvailable ? (
              <button className="primary-button full" disabled={loading}>
                <Smartphone size={18} /> {loading ? 'Sending payment prompt…' : `Pay ${currency.format(plan.amount)} with M-Pesa`}
              </button>
            ) : (
              <div className="subscription-payment-notice" role="status">
                <strong>M-Pesa prompts are not configured yet.</strong>
                <span>Contact the Nyumbara administrator to arrange subscription payment. Access returns after payment is confirmed.</span>
              </div>
            )}
          </form>
        ) : (
          <div className="subscription-payment-notice" role="status">
            <strong>Contact {workspace.landlord.name} to restore access.</strong>
            {workspace.landlord.email && <a href={`mailto:${workspace.landlord.email}`}>{workspace.landlord.email}</a>}
          </div>
        )}

        <div className="subscription-required-actions">
          {canPay && (
            <button className="subscription-check-button" onClick={onRefresh} disabled={loading}>
              {loading ? <RefreshCw className="spin" size={17} /> : <CheckCircle2 size={17} />}
              I’ve paid · Check access
            </button>
          )}
          <button className="subscription-logout-button" onClick={onLogout}><LogOut size={17} /> Sign out</button>
        </div>
        <div className="subscription-brand"><Building2 size={15} /> {canPay ? 'Nyumbara subscriptions' : workspace.landlord.name}</div>
      </section>
    </main>
  )
}
