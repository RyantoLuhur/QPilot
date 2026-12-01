const DEMO_SESSION_KEY = 'qp_demo_session_id'

export class ApiClientError extends Error {
  constructor(status, code, message, details = {}) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export async function apiRequest(path, { method = 'GET', body, token, demoSessionId } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const demoId = demoSessionId ?? localStorage.getItem(DEMO_SESSION_KEY)
  if (demoId) headers['X-Demo-Session'] = demoId

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    throw new ApiClientError(res.status, 'backend_unavailable', 'Backend API is not reachable.')
  }

  const data = await res.json()
  if (!res.ok) {
    const err = data?.error || {}
    throw new ApiClientError(
      res.status,
      err.code || 'request_failed',
      err.message || `Request failed (${res.status})`,
      err.details || {},
    )
  }
  return data
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}
