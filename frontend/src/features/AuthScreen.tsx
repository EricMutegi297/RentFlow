import { useState } from 'react'
import { ArrowRight, Building2, Eye, EyeOff, ShieldCheck } from 'lucide-react'

export type AuthValues = { firstName: string; lastName: string; username: string; identifier: string; email: string; password: string; token?: string; challengeId?: string; otp?: string }
type AuthMode = 'signup' | 'login' | 'forgot' | 'reset' | 'verify-otp' | 'resend-otp'

export function AuthScreen({ loading, onSubmit, initialMode = 'login', mfaChallenge, onCancelMfa, onResendMfa }: {
  loading: boolean
  onSubmit: (mode: AuthMode, values: AuthValues) => Promise<void>
  initialMode?: 'signup' | 'login'
  mfaChallenge: { challengeId: string; emailHint: string } | null
  onCancelMfa: () => void
  onResendMfa: () => Promise<void>
}) {
  const resetParams = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search)
  const resetToken = resetParams?.get('passwordReset') || ''
  const [mode, setMode] = useState<AuthMode>(resetParams?.has('passwordReset') ? 'reset' : initialMode)
  const [showPassword, setShowPassword] = useState(false)
  const [values, setValues] = useState<AuthValues>({ firstName: '', lastName: '', username: '', identifier: '', email: '', password: '', token: resetToken })
  const activeMode = mfaChallenge ? 'verify-otp' : mode
  const returnToLogin = () => {
    if (activeMode === 'reset') {
      window.history.replaceState({}, '', `${window.location.pathname}?auth=login`)
    }
    setValues((current) => ({ ...current, password: '', token: undefined }))
    setMode('login')
  }

  return (
    <main className="auth-layout">
      <section className="auth-brand-panel">
        <div className="auth-brand"><img src="/nyumbara-mark.svg" alt="" /><span>Nyumbara</span></div>
        <div>
          <span className="eyebrow light">Rental operations workspace</span>
          <h1>Every property, payment and service charge in one dependable ledger.</h1>
          <p>Purpose-built for Kenyan landlords, caretakers and tenants.</p>
        </div>
        <div className="trust-row"><ShieldCheck size={20} /><span>Secure role-based access</span><Building2 size={20} /><span>Portfolio-wide control</span></div>
      </section>
      <section className="auth-form-panel">
        <form onSubmit={(event) => { event.preventDefault(); void onSubmit(activeMode, { ...values, challengeId: mfaChallenge?.challengeId }) }}>
          <div className="auth-form-heading"><span>{activeMode === 'login' ? 'Welcome back' : activeMode === 'signup' ? 'Start your workspace' : activeMode === 'verify-otp' ? 'Two-step verification' : 'Account recovery'}</span><h2>{activeMode === 'login' ? 'Sign in to Nyumbara' : activeMode === 'signup' ? 'Create landlord account' : activeMode === 'forgot' ? 'Forgot password?' : activeMode === 'reset' ? 'Set a new password' : 'Verify your email'}</h2></div>
          {activeMode === 'verify-otp' && <p className="form-hint">Enter the six-digit code sent to {mfaChallenge?.emailHint || 'your registered email'}. It expires in 10 minutes.</p>}
          {activeMode === 'signup' && <><label><span>First name</span><input autoComplete="given-name" value={values.firstName} onChange={(event) => setValues({ ...values, firstName: event.target.value })} required /></label><label><span>Last name</span><input autoComplete="family-name" value={values.lastName} onChange={(event) => setValues({ ...values, lastName: event.target.value })} required /></label><label><span>Username</span><input autoComplete="username" value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })} required /></label></>}
          {(activeMode === 'login' || activeMode === 'forgot') && <label><span>Username or email</span><input autoComplete="username" value={values.identifier} onChange={(event) => setValues({ ...values, identifier: event.target.value })} required /></label>}
          {activeMode === 'signup' && <label><span>Email address</span><input type="email" autoComplete="email" value={values.email} onChange={(event) => setValues({ ...values, email: event.target.value })} required /></label>}
          {(activeMode === 'login' || activeMode === 'signup' || activeMode === 'reset') && <label><span>Password</span><div className="password-field"><input type={showPassword ? 'text' : 'password'} autoComplete={activeMode === 'login' ? 'current-password' : 'new-password'} minLength={8} value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} required /><button type="button" className="icon-button" title={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>}
          {activeMode === 'verify-otp' && <label><span>Six-digit email code</span><input className="otp-code-input" aria-label="Six-digit email verification code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={values.otp || ''} onChange={(event) => setValues({ ...values, otp: event.target.value.replace(/\D/g, '').slice(0, 6) })} required /></label>}
          <button className="primary-button full" disabled={loading}>{loading ? 'Please wait' : activeMode === 'login' ? 'Sign in' : activeMode === 'signup' ? 'Create account' : activeMode === 'forgot' ? 'Send reset link' : activeMode === 'reset' ? 'Reset password' : 'Verify code'} <ArrowRight size={18} /></button>
          {activeMode === 'login' && <button type="button" className="text-button" onClick={() => setMode('forgot')}>Forgot your password?</button>}
          {(activeMode === 'forgot' || activeMode === 'reset') && <button type="button" className="text-button" onClick={returnToLogin}>Back to sign in</button>}
          {(activeMode === 'login' || activeMode === 'signup') && <button type="button" className="text-button" onClick={() => setMode(activeMode === 'signup' ? 'login' : 'signup')}>{activeMode === 'signup' ? 'Already have an account? Sign in' : 'New to Nyumbara? Create an account'}</button>}
          {activeMode === 'verify-otp' && <button type="button" className="text-button" disabled={loading} onClick={() => { setValues((current) => ({ ...current, otp: '' })); void onResendMfa() }}>Send a new code</button>}
          {activeMode === 'verify-otp' && <button type="button" className="text-button" onClick={() => { setMode('login'); setValues((current) => ({ ...current, password: '', otp: '', challengeId: undefined })); onCancelMfa() }}>Back to sign in</button>}
        </form>
      </section>
    </main>
  )
}
