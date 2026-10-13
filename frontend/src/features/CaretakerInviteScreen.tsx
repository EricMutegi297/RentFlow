import { useEffect, useState } from 'react'
import { ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { apiRequest } from '../services/api'

type InviteDetails = { name: string; firstName?: string; lastName?: string; username?: string; email: string; phone: string }
type InviteValues = { firstName: string; lastName: string; username: string; fullName: string; phone: string; password: string; confirmPassword: string }

function invitationKind() {
  const kind = new URLSearchParams(window.location.search).get('inviteType')
  return kind === 'tenant' || kind === 'co-owner' ? kind : 'caretaker'
}

export function CaretakerInviteScreen({ token, loading, onComplete }: { token: string; loading: boolean; onComplete: (message: string) => void }) {
  const [details, setDetails] = useState<InviteDetails | null>(null)
  const [values, setValues] = useState<InviteValues>({ firstName: '', lastName: '', username: '', fullName: '', phone: '', password: '', confirmPassword: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const kind = invitationKind()
    apiRequest<InviteDetails>(`/auth/${kind}-invitations/${encodeURIComponent(token)}`)
      .then((data) => {
        setDetails(data)
        const names = data.name.trim().split(/\s+/)
        setValues((current) => ({ ...current, firstName: data.firstName || names[0] || '', lastName: data.lastName || names.slice(1).join(' '), username: data.username || '', fullName: data.name, phone: data.phone }))
      })
      .catch((inviteError) => setError(inviteError instanceof Error ? inviteError.message : 'This invitation is unavailable.'))
  }, [token])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (values.password !== values.confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    try {
      const kind = invitationKind()
      const payload = kind === 'co-owner'
        ? { token, fullName: `${values.firstName} ${values.lastName}`.trim(), phone: values.phone, password: values.password }
        : { token, firstName: values.firstName, lastName: values.lastName, username: values.username, fullName: `${values.firstName} ${values.lastName}`.trim(), phone: values.phone, password: values.password }
      const data = await apiRequest<{ message: string }>(`/auth/${kind}-invitations/accept`, {
        method: 'POST',
        body: JSON.stringify(payload)
      })
      onComplete(data.message)
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : 'Could not complete your profile.')
    }
  }

  const kind = invitationKind()
  const roleLabel = kind === 'co-owner' ? 'Co-owner' : kind === 'tenant' ? 'Tenant' : 'Caretaker'

  return <main className="auth-layout">
    <section className="auth-brand-panel"><div className="auth-brand"><img src="/nyumbara-mark.svg" alt="" /><span>Nyumbara</span></div><div><span className="eyebrow light">{roleLabel} onboarding</span><h1>Set up your secure {kind === 'co-owner' ? 'property workspace' : 'field-team workspace'}.</h1><p>Complete your profile and choose a password to access {kind === 'co-owner' ? 'the property you co-own' : 'your assigned properties'}.</p></div><div className="trust-row"><ShieldCheck size={20} /><span>Single-use secure invitation</span></div></section>
    <section className="auth-form-panel"><form onSubmit={submit}><div className="auth-form-heading"><span>Welcome to Nyumbara</span><h2>Complete your profile</h2></div>
      {error && <p className="form-error">{error}</p>}
      {details && <><label><span>Email address</span><input value={details.email} readOnly /></label><label><span>First name</span><input value={values.firstName} onChange={(event) => setValues({ ...values, firstName: event.target.value })} required /></label><label><span>Last name</span><input value={values.lastName} onChange={(event) => setValues({ ...values, lastName: event.target.value })} required /></label>{kind !== 'co-owner' && <label><span>Username</span><input value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })} required /></label>}<label><span>Phone number</span><input value={values.phone} onChange={(event) => setValues({ ...values, phone: event.target.value })} required /></label><label><span>Password</span><div className="password-field"><input type={showPassword ? 'text' : 'password'} minLength={8} value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} required /><button type="button" className="icon-button" title={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label><label><span>Confirm password</span><input type="password" minLength={8} value={values.confirmPassword} onChange={(event) => setValues({ ...values, confirmPassword: event.target.value })} required /></label><button className="primary-button full" disabled={loading}>{loading ? 'Please wait' : 'Complete profile'} <ArrowRight size={18} /></button></>}
    </form></section>
  </main>
}
