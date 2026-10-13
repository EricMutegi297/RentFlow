import { useState } from 'react'
import { FileText, LoaderCircle, LogOut, Upload } from 'lucide-react'
import { apiRequest, uploadProtected } from '../../services/api'
import type { Workspace } from '../../types'

export function AgreementUploadRequired({ workspace, onUploaded, onLogout }: {
  workspace: Workspace
  onUploaded: (workspace: Workspace) => void
  onLogout: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tenant = workspace.tenants.find((item) => item.id === workspace.currentUser.id)

  const submit = async () => {
    if (!tenant) {
      setError('Your tenant account could not be loaded. Sign out and sign in again.')
      return
    }
    if (!file) return
    setBusy(true)
    setError('')
    try {
      await uploadProtected(
        `/landlords/${encodeURIComponent(workspace.landlord.id)}/tenants/${encodeURIComponent(tenant.id)}/documents/tenant-lease`,
        file
      )
      const result = await apiRequest<{ workspace: Workspace }>('/auth/me')
      onUploaded(result.workspace)
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'The agreement could not be uploaded.')
    } finally {
      setBusy(false)
    }
  }

  return <main className="loading-screen">
    <section className="panel form-panel agreement-upload-panel">
      <FileText size={32} />
      <h1>Upload your signed tenancy agreement</h1>
      <p>Your one-week upload deadline has passed. Upload the signed agreement to restore access to your account.</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <label className="file-upload-field">
        <span>Agreement file (PDF, JPG, PNG or WebP)</span>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          onChange={(event) => setFile(event.target.files?.[0] || null)}
        />
      </label>
      <div className="form-actions">
        <button className="primary-button" disabled={busy || !file} onClick={() => void submit()}>
          {busy ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />}
          {busy ? 'Uploading…' : 'Upload agreement'}
        </button>
        <button className="secondary-button" disabled={busy} onClick={onLogout}><LogOut size={17} /> Sign out</button>
      </div>
    </section>
  </main>
}
