import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, LoaderCircle, X } from 'lucide-react'
import { ApiError, clearToken, apiRequest, downloadProtected, hasSessionMarker, markSessionPresent } from './services/api'
import type { HttpMethod, PlatformWorkspace, Workspace } from './types'
import { AuthScreen, type AuthValues } from './features/AuthScreen'
import { LandlordDashboard } from './features/landlord/LandlordDashboard'
import { CaretakerDashboard } from './features/caretaker/CaretakerDashboard'
import { TenantDashboard } from './features/tenant/TenantDashboard'
import { TenantProfileSetup } from './features/tenant/TenantProfileSetup'
import { AgreementUploadRequired } from './features/tenant/AgreementUploadRequired'
import { CaretakerInviteScreen } from './features/CaretakerInviteScreen'
import { PublicHome } from './features/PublicHome'
import { SuperAdminDashboard } from './features/admin/SuperAdminDashboard'
import { SubscriptionRequired } from './features/landlord/SubscriptionRequired'

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type AppWorkspace = Workspace | PlatformWorkspace
type AuthResponse = { message: string; workspace?: AppWorkspace; mfaRequired?: boolean; challengeId?: string; emailHint?: string }
type ActionResponse = { message: string; workspace: AppWorkspace }

export default function RoleDashboardsApp() {
  const [workspace, setWorkspace] = useState<AppWorkspace | null>(null)
  const [loading, setLoading] = useState(false)
  const [invitationToken, setInvitationToken] = useState('')
  const [restoring, setRestoring] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [showPublicHome, setShowPublicHome] = useState(true)
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('login')
  const [mfaChallenge, setMfaChallenge] = useState<{ challengeId: string; emailHint: string } | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [monitoringSubscriptionPayment, setMonitoringSubscriptionPayment] = useState(false)

  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => setMessage(''), 5000)
    return () => window.clearTimeout(timeout)
  }, [message])

  useEffect(() => {
    if (!error) return
    const timeout = window.setTimeout(() => setError(''), 7000)
    return () => window.clearTimeout(timeout)
  }, [error])

  useEffect(() => {
    let active = true
    const initialize = async () => {
      await Promise.resolve()
      if (!active) return

      const searchParams = new URLSearchParams(window.location.search)
      if (searchParams.has('passwordReset')) {
        clearToken()
        setAuthMode('login')
        setShowPublicHome(false)
        setRestoring(false)
        return
      }
      const token = searchParams.get('caretakerInvite') || ''
      if (token) {
        setInvitationToken(token)
        setRestoring(false)
        return
      }
      if (!hasSessionMarker()) {
        const requestedAuth = new URLSearchParams(window.location.search).get('auth')
        if (requestedAuth === 'signup' || requestedAuth === 'login') {
          setAuthMode(requestedAuth)
          setShowPublicHome(false)
        }
        setRestoring(false)
        return
      }

      try {
        const data = await apiRequest<{ workspace: AppWorkspace }>('/auth/me')
        if (active) setWorkspace(data.workspace)
      } catch (restoreError) {
        clearToken()
        if (active) setError(restoreError instanceof Error ? restoreError.message : 'Your session could not be restored. Please sign in again.')
      } finally {
        if (active) setRestoring(false)
      }
    }

    void initialize()

    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!workspace || !('landlord' in workspace)) return
    const params = new URLSearchParams(window.location.search)
    if (!params.has('cardPayment')) return
    const txRef = params.get('tx_ref') || ''
    const transactionId = params.get('transaction_id') || ''
    const status = params.get('status') || ''
    params.delete('cardPayment')
    params.delete('tx_ref')
    params.delete('transaction_id')
    params.delete('status')
    const query = params.toString()
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`)

    if (!txRef || !transactionId || (status && status !== 'successful')) {
      window.setTimeout(() => setMessage('Card checkout was not completed. No payment was recorded.'), 0)
      return
    }
    const timeout = window.setTimeout(() => {
      setLoading(true)
      setError('')
      void apiRequest<ActionResponse>(`/landlords/${workspace.landlord.id}/payments/card/verify`, {
        method: 'POST',
        body: JSON.stringify({ txRef, transactionId })
      }).then((data) => {
        setWorkspace(data.workspace)
        setMessage(data.message)
      }).catch((verificationError) => {
        setError(verificationError instanceof Error ? verificationError.message : 'Card payment verification failed.')
      }).finally(() => {
        setLoading(false)
      })
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [workspace])

  useEffect(() => {
    if (!workspace || !('landlord' in workspace) || workspace.currentUser.role !== 'tenant' ||
      workspace.currentUser.agreementUploaded || !workspace.currentUser.agreementUploadDueAt) return
    const dueAt = new Date(workspace.currentUser.agreementUploadDueAt).getTime()
    const delay = dueAt - Date.now()
    if (!Number.isFinite(dueAt) || delay <= 0) return
    let active = true
    const timeout = window.setTimeout(() => {
      void apiRequest<{ workspace: AppWorkspace }>('/auth/me')
        .then((data) => { if (active) setWorkspace(data.workspace) })
        .catch((agreementError) => { if (active) setError(agreementError instanceof Error ? agreementError.message : 'Could not refresh agreement status.') })
    }, delay + 100)
    return () => { active = false; window.clearTimeout(timeout) }
  }, [workspace])

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    const handleInstalled = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  const tenantSessionActive = Boolean(workspace && 'landlord' in workspace && workspace.currentUser.role === 'tenant')

  useEffect(() => {
    let active = true
    let syncing = false
    const syncActiveSession = async () => {
      if (syncing || !hasSessionMarker()) return
      syncing = true
      try {
        const data = await apiRequest<{ workspace: AppWorkspace }>('/auth/me')
        if (active) setWorkspace(data.workspace)
      } catch (syncError) {
        if (active && syncError instanceof ApiError && syncError.status === 401) {
          clearToken()
          setWorkspace(null)
          setError(syncError.message)
        }
      } finally {
        syncing = false
      }
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void syncActiveSession()
    }

    window.addEventListener('focus', syncActiveSession)
    document.addEventListener('visibilitychange', handleVisibility)
    const tenantRefreshInterval = tenantSessionActive
      ? window.setInterval(() => {
        if (document.visibilityState === 'visible') void syncActiveSession()
      }, 15000)
      : undefined
    return () => {
      active = false
      window.removeEventListener('focus', syncActiveSession)
      document.removeEventListener('visibilitychange', handleVisibility)
      if (tenantRefreshInterval !== undefined) window.clearInterval(tenantRefreshInterval)
    }
  }, [tenantSessionActive])

  useEffect(() => {
    if (!monitoringSubscriptionPayment) return
    let active = true
    const deadline = Date.now() + 5 * 60 * 1000
    let consecutiveFailures = 0
    let timeout: number | undefined

    const checkSubscriptionAccess = async () => {
      try {
        const data = await apiRequest<{ workspace: AppWorkspace }>('/auth/me')
        if (!active) return
        consecutiveFailures = 0
        setError('')
        setWorkspace(data.workspace)
        if ('landlord' in data.workspace && !data.workspace.access.locked) {
          setMonitoringSubscriptionPayment(false)
          setMessage('Payment confirmed. Your dashboard access has been restored.')
          return
        }
      } catch (checkError) {
        if (!active) return
        if (checkError instanceof ApiError && checkError.status === 401) {
          clearToken()
          setWorkspace(null)
          setMonitoringSubscriptionPayment(false)
          setError(checkError.message)
          return
        }
        consecutiveFailures += 1
        if (consecutiveFailures === 3) {
          setError(checkError instanceof Error
            ? `Could not check payment confirmation: ${checkError.message}`
            : 'Could not check payment confirmation. Retrying automatically.')
        }
      }

      if (Date.now() >= deadline) {
        setMonitoringSubscriptionPayment(false)
        setError(consecutiveFailures
          ? 'Could not confirm payment automatically. If you completed payment, tap “I’ve paid · Check access” or contact support.'
          : 'Payment confirmation is still pending. If you completed payment, tap “I’ve paid · Check access” or contact support.')
        return
      }
      timeout = window.setTimeout(() => { void checkSubscriptionAccess() }, Math.min(3000, deadline - Date.now()))
    }

    timeout = window.setTimeout(() => { void checkSubscriptionAccess() }, 3000)
    return () => {
      active = false
      if (timeout !== undefined) window.clearTimeout(timeout)
    }
  }, [monitoringSubscriptionPayment])

  const submitAuth = async (mode: 'signup' | 'login' | 'forgot' | 'reset' | 'verify-otp' | 'resend-otp', values: AuthValues) => {
    setLoading(true); setError(''); setMessage('')
    try {
      if (mode === 'verify-otp') {
        const data = await apiRequest<AuthResponse>('/auth/verify-login-otp', {
          method: 'POST',
          body: JSON.stringify({ challengeId: values.challengeId, code: values.otp })
        })
        if (!data.workspace) throw new Error('Sign-in could not be completed. Please try again.')
        markSessionPresent()
        setMfaChallenge(null)
        setWorkspace(data.workspace)
        setMessage(data.message)
        return
      }
      if (mode === 'resend-otp') {
        const data = await apiRequest<AuthResponse>('/auth/resend-login-otp', {
          method: 'POST',
          body: JSON.stringify({ challengeId: mfaChallenge?.challengeId })
        })
        if (!data.challengeId) throw new Error('Could not send a new verification code.')
        setMfaChallenge({ challengeId: data.challengeId, emailHint: data.emailHint || 'your registered email' })
        setMessage(data.message)
        return
      }
      if (mode === 'forgot') {
        const data = await apiRequest<{ message: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ identifier: values.identifier }) })
        setMessage(data.message)
        return
      }
      if (mode === 'reset') {
        const data = await apiRequest<{ message: string }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: values.token, password: values.password }) })
        clearToken()
        setWorkspace(null)
        window.history.replaceState({}, '', `${window.location.pathname}?auth=login`)
        setAuthMode('login')
        setShowPublicHome(false)
        setMessage(data.message)
        return
      }
      const body = mode === 'signup' ? values : { identifier: values.identifier, password: values.password }
      const data = await apiRequest<AuthResponse>(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(body) })
      if (data.mfaRequired && data.challengeId) {
        setMfaChallenge({ challengeId: data.challengeId, emailHint: data.emailHint || 'your registered email' })
        setMessage(data.message)
        return
      }
      if (!data.workspace) throw new Error('Sign-in could not be completed. Please try again.')
      markSessionPresent()
      setWorkspace(data.workspace)
      setMessage(data.message)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Authentication failed.')
    } finally { setLoading(false) }
  }

  const performAction = async (path: string, body: Record<string, unknown> = {}, method: HttpMethod = 'POST') => {
    if (!workspace || !('landlord' in workspace)) return false
    setLoading(true); setError(''); setMessage('')
    try {
      const data = await apiRequest<ActionResponse>(`/landlords/${workspace.landlord.id}${path}`, { method, body: JSON.stringify(body) })
      setWorkspace(data.workspace)
      if (path === '/subscribe') {
        setMonitoringSubscriptionPayment(true)
        setMessage('M-Pesa prompt sent. Your dashboard will open automatically after payment is confirmed.')
      } else {
        setMessage(data.message)
      }
      return true
    } catch (actionError) {
      const text = actionError instanceof Error ? actionError.message : 'Update failed.'
      if (actionError instanceof ApiError && (actionError.status === 401 || actionError.status === 403)) {
        try {
          const data = await apiRequest<{ workspace: AppWorkspace }>('/auth/me')
          if (data.workspace.currentUser.id !== workspace.currentUser.id || data.workspace.currentUser.role !== workspace.currentUser.role) {
            setWorkspace(data.workspace)
            setError(`The active session changed to ${data.workspace.currentUser.name} (${data.workspace.currentUser.role}). Sign in as the landlord admin to manage unit information.`)
            return false
          }
        } catch (sessionError) {
          if (sessionError instanceof ApiError && sessionError.status === 401) {
            clearToken()
            setWorkspace(null)
          }
        }
      }
      if (text.toLowerCase().includes('session')) { clearToken(); setWorkspace(null) }
      setError(text)
      return false
    } finally { setLoading(false) }
  }

  const download = async (path: string, filename: string) => {
    setError('')
    try { await downloadProtected(path, filename) }
    catch (downloadError) { setError(downloadError instanceof Error ? downloadError.message : 'Download failed.') }
  }

  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const data = await apiRequest<{ workspace: AppWorkspace }>('/auth/me')
      setWorkspace(data.workspace)
      setMessage('Workspace refreshed.')
    } catch (refreshError) { setError(refreshError instanceof Error ? refreshError.message : 'Refresh failed.') }
    finally { setLoading(false) }
  }, [])

  const logout = () => {
    void apiRequest('/auth/logout', { method: 'POST' }).catch(() => undefined)
    clearToken()
    setWorkspace(null)
    setMessage('Signed out successfully.')
    setError('')
  }

  const openAuth = (mode: 'signup' | 'login') => {
    setAuthMode(mode)
    setShowPublicHome(false)
    window.history.pushState({}, '', `${window.location.pathname}?auth=${mode}`)
  }

  const installApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt()
      const result = await installPrompt.userChoice
      setInstallPrompt(null)
      setMessage(result.outcome === 'accepted' ? 'Nyumbara was added to your home screen.' : 'Installation was cancelled.')
      return
    }
    setMessage(/iphone|ipad|ipod/i.test(navigator.userAgent)
      ? 'Tap Share in Safari, then choose “Add to Home Screen”.'
      : 'Open your browser menu and choose “Install app” or “Add to Home screen”.')
  }

  if (restoring) return <main className="loading-screen"><img src="/nyumbara-mark.svg" alt="" /><LoaderCircle className="spin" size={24} /><span>Opening your workspace</span></main>

  if (invitationToken && !workspace) return <CaretakerInviteScreen token={invitationToken} loading={loading} onComplete={(nextMessage) => { setInvitationToken(''); window.history.replaceState({}, '', window.location.pathname); setMessage(nextMessage) }} />

  const agreementUploadRequired = Boolean(
    workspace &&
    'landlord' in workspace &&
    workspace.currentUser.role === 'tenant' &&
    workspace.currentUser.agreementUploadRequired
  )
  const subscriptionLocked = Boolean(
    workspace &&
    'landlord' in workspace &&
    (workspace.access.locked || workspace.access.status === 'expired')
  )

  return <div className="app-shell">
    {message && <div className="toast success"><CheckCircle2 size={18} /><span>{message}</span><button title="Dismiss" onClick={() => setMessage('')}><X size={16} /></button></div>}
    {error && <div className="toast error"><AlertCircle size={18} /><span>{error}</span><button title="Dismiss" onClick={() => setError('')}><X size={16} /></button></div>}
    {workspace && 'landlord' in workspace && subscriptionLocked && <SubscriptionRequired workspace={workspace} loading={loading} onAction={performAction} onRefresh={() => void refresh()} onLogout={logout} />}
    {workspace && 'landlord' in workspace && !subscriptionLocked && workspace.currentUser.role === 'tenant' && agreementUploadRequired && <AgreementUploadRequired workspace={workspace} onUploaded={(nextWorkspace) => { setWorkspace(nextWorkspace); setMessage('Signed agreement uploaded. Your account access has been restored.') }} onLogout={logout} />}
    {workspace && 'landlord' in workspace && !subscriptionLocked && workspace.currentUser.role === 'tenant' && !agreementUploadRequired && workspace.currentUser.profileComplete === false && <TenantProfileSetup workspace={workspace} onComplete={(nextWorkspace) => { setWorkspace(nextWorkspace); setMessage('Profile completed. Your ID is pending landlord, co-owner or manager review; you can use the workspace while it is reviewed.') }} />}
    {!workspace && showPublicHome && <PublicHome onGetStarted={() => openAuth('signup')} onSignIn={() => openAuth('login')} onInstall={() => void installApp()} />}
    {!workspace && !showPublicHome && <AuthScreen key={new URLSearchParams(window.location.search).has('passwordReset') ? 'password-reset' : authMode} loading={loading} initialMode={authMode} mfaChallenge={mfaChallenge} onCancelMfa={() => setMfaChallenge(null)} onResendMfa={() => submitAuth('resend-otp', { firstName: '', lastName: '', username: '', identifier: '', email: '', password: '' })} onSubmit={submitAuth} />}
    {workspace && 'landlord' in workspace && !subscriptionLocked && (workspace.currentUser.role === 'landlord' || workspace.currentUser.role === 'co_owner') && <LandlordDashboard workspace={workspace} loading={loading} onAction={performAction} onDownload={download} onRefresh={refresh} onLogout={logout} />}
    {workspace && 'landlord' in workspace && !subscriptionLocked && workspace.currentUser.role === 'caretaker' && <CaretakerDashboard workspace={workspace} loading={loading} onAction={performAction} onDownload={download} onRefresh={refresh} onLogout={logout} />}
    {workspace && 'landlord' in workspace && !subscriptionLocked && workspace.currentUser.role === 'tenant' && !agreementUploadRequired && workspace.currentUser.profileComplete !== false && <TenantDashboard workspace={workspace} loading={loading} onAction={performAction} onDownload={download} onRefresh={refresh} onLogout={logout} />}
    {workspace && 'platform' in workspace && <SuperAdminDashboard workspace={workspace} loading={loading} onRefresh={() => void refresh()} onLogout={logout} />}
  </div>
}
