import { useState } from 'react'
import { ArrowRight, Building2, Eye, EyeOff, ShieldCheck } from 'lucide-react'

export type AuthValues = { firstName: string; lastName: string; username: string; identifier: string; email: string; password: string; token?: string }

export function AuthScreen({ loading, onSubmit, initialMode = 'login' }: { loading: boolean; onSubmit: (mode: 'signup' | 'login' | 'forgot' | 'reset', values: AuthValues) => Promise<void>; initialMode?: 'signup' | 'login' }) {
  const resetToken = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('passwordReset') || ''
  const [mode, setMode] = useState<'signup' | 'login' | 'forgot' | 'reset'>(resetToken ? 'reset' : initialMode)
  const [showPassword, setShowPassword] = useState(false)
  const [values, setValues] = useState<AuthValues>({ firstName: '', lastName: '', username: '', identifier: '', email: '', password: '', token: resetToken })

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
        <form onSubmit={(event) => { event.preventDefault(); void onSubmit(mode, values) }}>
          <div className="auth-form-heading"><span>{mode === 'login' ? 'Welcome back' : mode === 'signup' ? 'Start your workspace' : 'Account recovery'}</span><h2>{mode === 'login' ? 'Sign in to Nyumbara' : mode === 'signup' ? 'Create landlord account' : mode === 'forgot' ? 'Forgot password?' : 'Set a new password'}</h2></div>
          {mode === 'signup' && <><label><span>First name</span><input autoComplete="given-name" value={values.firstName} onChange={(event) => setValues({ ...values, firstName: event.target.value })} required /></label><label><span>Last name</span><input autoComplete="family-name" value={values.lastName} onChange={(event) => setValues({ ...values, lastName: event.target.value })} required /></label><label><span>Username</span><input autoComplete="username" value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })} required /></label></>}
          {(mode === 'login' || mode === 'forgot') && <label><span>Username or email</span><input autoComplete="username" value={values.identifier} onChange={(event) => setValues({ ...values, identifier: event.target.value })} required /></label>}
          {mode === 'signup' && <label><span>Email address</span><input type="email" autoComplete="email" value={values.email} onChange={(event) => setValues({ ...values, email: event.target.value })} required /></label>}
          {(mode === 'login' || mode === 'signup' || mode === 'reset') && <label><span>Password</span><div className="password-field"><input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} required /><button type="button" className="icon-button" title={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>}
          <button className="primary-button full" disabled={loading}>{loading ? 'Please wait' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Reset password'} <ArrowRight size={18} /></button>
          {mode === 'login' && <button type="button" className="text-button" onClick={() => setMode('forgot')}>Forgot your password?</button>}
          <button type="button" className="text-button" onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}>{mode === 'signup' ? 'Already have an account? Sign in' : 'New to Nyumbara? Create an account'}</button>
        </form>
      </section>
    </main>
  )
}
