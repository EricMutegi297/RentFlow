const configuredApiBase = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '')
const sessionMarker = 'rentflow-session-present'

function getApiBase() {
  if (configuredApiBase) {
    if (process.env.NODE_ENV === 'production' && new URL(configuredApiBase).protocol !== 'https:') {
      throw new Error('The Nyumbara API must use a secure HTTPS connection.')
    }
    return configuredApiBase
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_API_URL must be configured with the deployed Nyumbara API URL.')
  }

  return typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:5100/api`
    : 'http://localhost:5100/api'
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function getConnectionError(error: unknown) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return new Error('No internet connection. Please check your connection and try again.')
  }
  if (error instanceof TypeError) {
    return new Error("We couldn't reach Nyumbara. Please check your connection and try again.")
  }
  return null
}

function getOfflineResponseError(response: Response) {
  if (typeof navigator !== 'undefined' && !navigator.onLine && response.status >= 500) {
    return new Error('No internet connection. Please check your connection and try again.')
  }
  return null
}

export function markSessionPresent() {
  if (typeof window !== 'undefined') window.sessionStorage.setItem(sessionMarker, '1')
}

export function hasSessionMarker() {
  return typeof window !== 'undefined' && window.sessionStorage.getItem(sessionMarker) === '1'
}

export function clearToken() {
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(sessionMarker)
}

export async function apiRequest<T>(path: string, options: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  let response: Response
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      ...options,
      credentials: 'include',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('The request timed out. Check that Nyumbara is running, then refresh the page.')
    }
    const connectionError = getConnectionError(error)
    if (connectionError) throw connectionError
    throw error
  } finally {
    window.clearTimeout(timeout)
    options.signal?.removeEventListener('abort', onAbort)
  }
  const contentType = response.headers.get('content-type') || ''
  const payload = contentType.includes('application/json') ? await response.json() : await response.text()
  if (!response.ok) {
    const offlineError = getOfflineResponseError(response)
    if (offlineError) throw offlineError
    const message = typeof payload === 'string'
      ? payload.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : payload?.message
    throw new ApiError(message || 'Request failed.', response.status)
  }
  return payload as T
}

export async function uploadProtected<T>(path: string, file: File): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  let response: Response
  try {
    const form = new FormData()
    form.append('file', file)
    response = await fetch(`${getApiBase()}${path}`, {
      method: 'POST',
      credentials: 'include',
      signal: controller.signal,
      body: form,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('The upload timed out. Please try again.')
    }
    const connectionError = getConnectionError(error)
    if (connectionError) throw connectionError
    throw error
  } finally {
    window.clearTimeout(timeout)
  }

  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const offlineError = getOfflineResponseError(response)
    if (offlineError) throw offlineError
    throw new ApiError(payload?.message || 'Upload failed.', response.status)
  }
  if (!payload || typeof payload !== 'object') throw new Error('The server returned an invalid upload response.')
  return payload as T
}

export async function downloadProtected(path: string, filename: string) {
  let response: Response
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      credentials: 'include',
    })
  } catch (error) {
    const connectionError = getConnectionError(error)
    if (connectionError) throw connectionError
    throw error
  }
  if (!response.ok) {
    const offlineError = getOfflineResponseError(response)
    if (offlineError) throw offlineError
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.message || 'Download failed.')
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
