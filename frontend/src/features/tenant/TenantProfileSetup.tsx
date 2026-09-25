import { useState } from 'react'
import { ArrowRight, FileUp, ShieldCheck } from 'lucide-react'
import { apiRequest } from '../../services/api'
import type { Workspace } from '../../types'

export function TenantProfileSetup({ workspace, onComplete }: { workspace: Workspace; onComplete: (workspace: Workspace) => void }) {
  const [form, setForm] = useState({ idDocumentUrl: '', nextOfKinFirstName: '', nextOfKinLastName: '', nextOfKinPhone: '', nextOfKinIdNumber: '', nextOfKinRelationship: '' })
  const [fileName, setFileName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const attachId = (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { setError('The ID copy must be 5 MB or smaller.'); return }
    const reader = new FileReader()
    reader.onload = () => { setForm((current) => ({ ...current, idDocumentUrl: String(reader.result || '') })); setFileName(file.name); setError('') }
    reader.onerror = () => setError('Could not read the selected ID copy.')
    reader.readAsDataURL(file)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true); setError('')
    try {
      const data = await apiRequest<{ workspace: Workspace }>(`/landlords/${workspace.landlord.id}/tenants/${workspace.currentUser.id}/profile`, { method: 'PUT', body: JSON.stringify(form) })
      onComplete(data.workspace)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not update your profile.')
    } finally { setLoading(false) }
  }

  return <main className="auth-layout">
    <section className="auth-brand-panel"><div className="auth-brand"><img src="/rentflow-logo.png" alt="" /><span>RentFlow</span></div><div><span className="eyebrow light">Tenant profile</span><h1>Complete your profile before entering your workspace.</h1><p>Your lease has started. Add your identification and next-of-kin details to finish account setup.</p></div><div className="trust-row"><ShieldCheck size={20} /><span>Your information is protected</span></div></section>
    <section className="auth-form-panel"><form onSubmit={submit}><div className="auth-form-heading"><span>{workspace.currentUser.name}</span><h2>Update your profile</h2></div>{error && <p className="form-error">{error}</p>}
      <label><span>Copy of ID</span><input type="file" accept="image/*,.pdf" onChange={(event) => attachId(event.target.files?.[0])} required />{fileName && <small>{fileName}</small>}</label>
      <div className="form-grid two-columns"><label><span>Next of kin first name</span><input value={form.nextOfKinFirstName} onChange={(event) => setForm({ ...form, nextOfKinFirstName: event.target.value })} required /></label><label><span>Next of kin last name</span><input value={form.nextOfKinLastName} onChange={(event) => setForm({ ...form, nextOfKinLastName: event.target.value })} required /></label><label><span>Next of kin mobile number</span><input value={form.nextOfKinPhone} onChange={(event) => setForm({ ...form, nextOfKinPhone: event.target.value })} required /></label><label><span>Next of kin ID number</span><input value={form.nextOfKinIdNumber} onChange={(event) => setForm({ ...form, nextOfKinIdNumber: event.target.value })} required /></label><label><span>Relationship</span><select value={form.nextOfKinRelationship} onChange={(event) => setForm({ ...form, nextOfKinRelationship: event.target.value })} required><option value="">Select relationship</option><option value="Parent/Guardian">Parent/Guardian</option><option value="Child">Child</option><option value="Spouse">Spouse</option></select></label></div>
      <button className="primary-button full" disabled={loading || !form.idDocumentUrl}>{loading ? 'Saving profile' : 'Save profile'} <FileUp size={17} /><ArrowRight size={17} /></button>
    </form></section>
  </main>
}
