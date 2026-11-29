import { useState } from 'react'
import { ArrowRight, FileUp, ShieldCheck } from 'lucide-react'
import { apiRequest, uploadProtected } from '../../services/api'
import type { Workspace } from '../../types'

export function TenantProfileSetup({ workspace, onComplete }: { workspace: Workspace; onComplete: (workspace: Workspace) => void }) {
  const tenant = workspace.tenants.find((item) => item.id === workspace.currentUser.id)
  const existingIdDocument = tenant?.documents?.find((document) =>
    document.id === tenant.identityVerificationDocumentId && document.category === 'tenant-id'
  )
  const replacementRequired = workspace.currentUser.identityVerificationStatus === 'rejected'
  const [form, setForm] = useState(() => ({
    nextOfKinFirstName: tenant?.nextOfKinFirstName || '',
    nextOfKinLastName: tenant?.nextOfKinLastName || '',
    nextOfKinPhone: tenant?.nextOfKinPhone || '',
    nextOfKinIdNumber: tenant?.nextOfKinIdNumber || '',
    nextOfKinRelationship: tenant?.nextOfKinRelationship || ''
  }))
  const [idFile, setIdFile] = useState<File | null>(null)
  const [fileName, setFileName] = useState(existingIdDocument?.filename || '')
  const [idUploadComplete, setIdUploadComplete] = useState(Boolean(existingIdDocument && !replacementRequired))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const attachId = (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { setError('The ID copy must be 5 MB or smaller.'); return }
    setIdFile(file)
    setFileName(file.name)
    setIdUploadComplete(false)
    setError('')
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!tenant) {
      setError('Your tenant account could not be loaded. Sign out and sign in again.')
      return
    }
    if (replacementRequired && !idFile) {
      setError('Upload a clearer image of your national ID card to resubmit it.')
      return
    }
    if (!idFile && !existingIdDocument && !idUploadComplete) {
      setError('Attach a copy of your national ID card.')
      return
    }
    setLoading(true); setError('')
    try {
      if (idFile && !idUploadComplete) {
        await uploadProtected(
          `/landlords/${encodeURIComponent(workspace.landlord.id)}/tenants/${encodeURIComponent(tenant.id)}/documents/tenant-id`,
          idFile
        )
        setIdUploadComplete(true)
      }
      const data = await apiRequest<{ workspace: Workspace }>(`/landlords/${workspace.landlord.id}/tenants/${workspace.currentUser.id}/profile`, { method: 'PUT', body: JSON.stringify(form) })
      onComplete(data.workspace)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not update your profile.')
    } finally { setLoading(false) }
  }

  return <main className="auth-layout">
    <section className="auth-brand-panel"><div className="auth-brand"><img src="/nyumbara-mark.svg" alt="" /><span>Nyumbara</span></div><div><span className="eyebrow light">Tenant profile</span><h1>Complete your profile before entering your workspace.</h1><p>Your lease has started. Add your national ID card and next-of-kin details to finish account setup.</p></div><div className="trust-row"><ShieldCheck size={20} /><span>Your information is protected</span></div></section>
    <section className="auth-form-panel"><form onSubmit={submit}><div className="auth-form-heading"><span>{workspace.currentUser.name}</span><h2>Update your profile</h2></div>{error && <p className="form-error">{error}</p>}
      {replacementRequired && <p className="form-error">The previous ID image was rejected. Upload a clear new image to resubmit it.</p>}
      <label><span>National ID card image</span><input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.pdf,application/pdf" onChange={(event) => attachId(event.target.files?.[0])} required={replacementRequired || !existingIdDocument} />{fileName && <small>{fileName}</small>}<small>Upload a clear photo of the front of your ID. PDFs are accepted but will need manual review.</small></label>
      <div className="form-grid two-columns"><label><span>Next of kin first name</span><input value={form.nextOfKinFirstName} onChange={(event) => setForm({ ...form, nextOfKinFirstName: event.target.value })} required /></label><label><span>Next of kin last name</span><input value={form.nextOfKinLastName} onChange={(event) => setForm({ ...form, nextOfKinLastName: event.target.value })} required /></label><label><span>Next of kin mobile number</span><input value={form.nextOfKinPhone} onChange={(event) => setForm({ ...form, nextOfKinPhone: event.target.value })} required /></label><label><span>Next of kin ID number</span><input value={form.nextOfKinIdNumber} onChange={(event) => setForm({ ...form, nextOfKinIdNumber: event.target.value })} required /></label><label><span>Relationship</span><select value={form.nextOfKinRelationship} onChange={(event) => setForm({ ...form, nextOfKinRelationship: event.target.value })} required><option value="">Select relationship</option><option value="Parent/Guardian">Parent/Guardian</option><option value="Child">Child</option><option value="Spouse">Spouse</option></select></label></div>
      <button className="primary-button full" disabled={loading || (!idFile && (!existingIdDocument || replacementRequired) && !idUploadComplete)}>{loading ? 'Saving profile' : 'Save profile'} <FileUp size={17} /><ArrowRight size={17} /></button>
    </form></section>
  </main>
}
