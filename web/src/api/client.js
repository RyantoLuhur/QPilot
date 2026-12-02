const DEMO_SESSION_KEY = 'qp_demo_session_id'

export class ApiClientError extends Error {
  constructor(status, code, message, details = {}, requestId = null) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.requestId = requestId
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
    throw new ApiClientError(
      res.status,
      'backend_unavailable',
      'Backend API is not reachable.',
      {},
      res.headers.get('x-request-id'),
    )
  }

  const data = await res.json()
  if (!res.ok) {
    const err = data?.error || {}
    const requestId = res.headers.get('x-request-id')
    if (res.status === 401 && token && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qp:auth-invalid'))
    }
    throw new ApiClientError(
      res.status,
      err.code || 'request_failed',
      err.message || `Request failed (${res.status})`,
      err.details || {},
      requestId,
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

const SYNC_CHANNEL = 'queuepilot_sync'

export function broadcastQueueSync(payload = {}) {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL)
    ch.postMessage({ type: 'queue_update', ...payload })
    ch.close()
  } catch {
    // Ignore unsupported environments
  }
}

export function subscribeQueueRealtime({ token, onUpdate }) {
  const cleanups = []

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(SYNC_CHANNEL)
      ch.onmessage = (ev) => {
        if (ev?.data?.type === 'queue_update') onUpdate(ev.data)
      }
      cleanups.push(() => ch.close())
    } catch {
      // Ignore
    }
  }

  if (token && typeof EventSource !== 'undefined') {
    const es = new EventSource(`/api/queue/stream?token=${encodeURIComponent(token)}`)
    const handleQueueEvent = (ev) => {
      try {
        onUpdate(JSON.parse(ev.data || '{}'))
      } catch {
        onUpdate({})
      }
    }
    // The server rotates the SSE connection periodically. Let EventSource
    // reconnect; the init event carries the latest queue number after reconnect.
    es.addEventListener('init', handleQueueEvent)
    es.addEventListener('queue_update', handleQueueEvent)
    cleanups.push(() => es.close())
  }

  const onFocus = () => onUpdate()
  const onVisible = () => {
    if (!document.hidden) onUpdate()
  }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisible)
  cleanups.push(() => {
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onVisible)
  })

  return () => {
    cleanups.forEach((fn) => fn())
  }
}
