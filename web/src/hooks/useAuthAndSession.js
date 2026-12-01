import { useState, useCallback, useEffect } from 'react'
import { apiRequest, ApiClientError } from '../api/client.js'

const STUDENT_TOKEN_KEY = 'qp_student_token'
const STUDENT_SESSION_KEY = 'qp_student_session_id'
const STAFF_TOKEN_KEY = 'qp_staff_token'
const DEMO_SESSION_KEY = 'qp_demo_session_id'
const AUTH_DEMO_SESSION_KEY = 'qp_auth_demo_session_id'

const MOCK_TICKET_DB = {
  K7P2QX: 42,
  M3NQ9R: 38,
  B8XW2T: 51,
  P4YZ6K: 29,
}

export function useAuthAndSession() {
  const [demoSessionId, setDemoSessionId] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('demo')
    const targetId = fromUrl || localStorage.getItem(DEMO_SESSION_KEY)
    const tokenDemoId = localStorage.getItem(AUTH_DEMO_SESSION_KEY)
    if (targetId && tokenDemoId !== targetId) {
      // Auth tokens are queue-scoped. Do not reuse credentials from a different
      // demo queue just because its ID is shown in the current URL.
      localStorage.removeItem(STAFF_TOKEN_KEY)
      localStorage.removeItem(STUDENT_TOKEN_KEY)
      localStorage.removeItem(STUDENT_SESSION_KEY)
      localStorage.removeItem('qp_queue_number')
      localStorage.removeItem(AUTH_DEMO_SESSION_KEY)
    }
    if (fromUrl) localStorage.setItem(DEMO_SESSION_KEY, fromUrl)
    return targetId
  })

  const [studentToken, setStudentToken] = useState(() => localStorage.getItem(STUDENT_TOKEN_KEY))
  const [studentSessionId, setStudentSessionId] = useState(() => localStorage.getItem(STUDENT_SESSION_KEY))
  const [staffToken, setStaffToken] = useState(() => localStorage.getItem(STAFF_TOKEN_KEY))

  // A deployment/database change can invalidate previously saved tokens.
  // Drop those credentials so protected pages redirect to sign-in instead of
  // polling the API with the same rejected token forever.
  useEffect(() => {
    const handleInvalidAuth = () => {
      localStorage.removeItem(STAFF_TOKEN_KEY)
      localStorage.removeItem(STUDENT_TOKEN_KEY)
      setStaffToken(null)
      setStudentToken(null)
    }
    window.addEventListener('qp:auth-invalid', handleInvalidAuth)
    return () => window.removeEventListener('qp:auth-invalid', handleInvalidAuth)
  }, [])

  // If browser still holds an old offline mock token (stf_ / stu_) while backend is live, clear it
  useEffect(() => {
    const hasMockStaff = staffToken?.startsWith('stf_')
    const hasMockStudent = studentToken?.startsWith('stu_')
    if (!hasMockStaff && !hasMockStudent) return
    apiRequest('/api/health')
      .then(() => {
        if (hasMockStaff) {
          localStorage.removeItem(STAFF_TOKEN_KEY)
          setStaffToken(null)
        }
        if (hasMockStudent) {
          localStorage.removeItem(STUDENT_TOKEN_KEY)
          localStorage.removeItem(STUDENT_SESSION_KEY)
          setStudentToken(null)
          setStudentSessionId(null)
        }
      })
      .catch(() => {})
  }, [staffToken, studentToken])

  const updateDemoSessionId = useCallback((nextId) => {
    if (!nextId) return
    const tokenDemoId = localStorage.getItem(AUTH_DEMO_SESSION_KEY)
    const hasSavedAuth = localStorage.getItem(STAFF_TOKEN_KEY) || localStorage.getItem(STUDENT_TOKEN_KEY)
    if (hasSavedAuth && tokenDemoId !== nextId) {
      // The server switched this browser to the shared queue. Old credentials
      // remain bound to its previous private queue, so require a fresh login.
      localStorage.removeItem(STAFF_TOKEN_KEY)
      localStorage.removeItem(STUDENT_TOKEN_KEY)
      localStorage.removeItem(STUDENT_SESSION_KEY)
      localStorage.removeItem('qp_queue_number')
      localStorage.removeItem(AUTH_DEMO_SESSION_KEY)
      setStaffToken(null)
      setStudentToken(null)
      setStudentSessionId(null)
    }
    localStorage.setItem(DEMO_SESSION_KEY, nextId)
    setDemoSessionId(nextId)

    const oldTokenDemoId = localStorage.getItem(AUTH_DEMO_SESSION_KEY)
    const storedStudentCode = localStorage.getItem('qp_claimed_code')
    if (window.location.pathname === '/student' && storedStudentCode && oldTokenDemoId !== nextId) {
      const rebindStudent = async () => {
        let res
        try {
          res = await apiRequest('/api/auth/student/resume', {
            method: 'POST',
            body: { ticket_code: storedStudentCode },
            demoSessionId: nextId,
          })
        } catch (err) {
          if (!(err instanceof ApiClientError) || err.status !== 404) return
          try {
            res = await apiRequest('/api/auth/student/claim', {
              method: 'POST',
              body: { ticket_code: storedStudentCode },
              demoSessionId: nextId,
            })
          } catch {
            return
          }
        }
        if (!res?.token) return
        localStorage.setItem(STUDENT_TOKEN_KEY, res.token)
        localStorage.setItem(STUDENT_SESSION_KEY, res.session_id)
        localStorage.setItem('qp_queue_number', String(res.queue_number))
        localStorage.setItem(AUTH_DEMO_SESSION_KEY, res.demo_session_id ?? nextId)
        setStudentToken(res.token)
        setStudentSessionId(res.session_id)
      }
      rebindStudent()
    }
  }, [])

  // Verify a stored demo session before the app uses it. A stale id (expired queue,
  // or one left over from a database swap) makes the server silently create a new
  // queue, which is how the staff and student windows end up on different numbers.
  // Calling the session endpoint with the stored id returns the canonical id.
  useEffect(() => {
    let cancelled = false
    const existing = localStorage.getItem(DEMO_SESSION_KEY)
    if (!existing) return undefined
    apiRequest('/api/demo/session', { demoSessionId: existing })
      .then((res) => {
        if (cancelled) return
        if (res?.demo_session_id) updateDemoSessionId(res.demo_session_id)
      })
      .catch(() => {
        // Backend unreachable: keep the stored id and let the app continue.
      })
    return () => {
      cancelled = true
    }
  }, [updateDemoSessionId])

  const claimTicket = useCallback(
    async (code) => {
      const cleaned = code.trim().toUpperCase()
      try {
        const res = await apiRequest('/api/auth/student/claim', {
          method: 'POST',
          body: { ticket_code: cleaned },
          demoSessionId,
        })
        if (res.demo_session_id) updateDemoSessionId(res.demo_session_id)
        localStorage.setItem(STUDENT_TOKEN_KEY, res.token)
        localStorage.setItem(STUDENT_SESSION_KEY, res.session_id)
        if (res.demo_session_id ?? demoSessionId) {
          localStorage.setItem(AUTH_DEMO_SESSION_KEY, res.demo_session_id ?? demoSessionId)
        }
        localStorage.setItem('qp_claimed_code', cleaned)
        localStorage.setItem('qp_queue_number', String(res.queue_number))
        setStudentToken(res.token)
        setStudentSessionId(res.session_id)
        return { ok: true, token: res.token, sessionId: res.session_id, queueNumber: res.queue_number, code: cleaned }
      } catch (err) {
        if (err instanceof ApiClientError && err.code !== 'backend_unavailable') {
          return { ok: false, error: err.message }
        }
        // Offline / Vite-only fallback
        const queueNumber = MOCK_TICKET_DB[cleaned]
        if (!queueNumber) {
          return { ok: false, error: 'Ticket code not found or already claimed.' }
        }
        const token = 'stu_' + cleaned + '_local'
        const sid = 'local-' + cleaned
        localStorage.setItem(STUDENT_TOKEN_KEY, token)
        localStorage.setItem(STUDENT_SESSION_KEY, sid)
        localStorage.setItem('qp_claimed_code', cleaned)
        localStorage.setItem('qp_queue_number', String(queueNumber))
        setStudentToken(token)
        setStudentSessionId(sid)
        return { ok: true, token, sessionId: sid, queueNumber, code: cleaned }
      }
    },
    [demoSessionId, updateDemoSessionId],
  )

  const resumeStudent = useCallback(
    async (code) => {
      const cleaned = code.trim().toUpperCase()
      try {
        const res = await apiRequest('/api/auth/student/resume', {
          method: 'POST',
          body: { ticket_code: cleaned },
          demoSessionId,
        })
        if (res.demo_session_id) updateDemoSessionId(res.demo_session_id)
        localStorage.setItem(STUDENT_TOKEN_KEY, res.token)
        localStorage.setItem(STUDENT_SESSION_KEY, res.session_id)
        if (res.demo_session_id ?? demoSessionId) {
          localStorage.setItem(AUTH_DEMO_SESSION_KEY, res.demo_session_id ?? demoSessionId)
        }
        localStorage.setItem('qp_queue_number', String(res.queue_number))
        setStudentToken(res.token)
        setStudentSessionId(res.session_id)
        return { ok: true, token: res.token, sessionId: res.session_id, queueNumber: res.queue_number, code: cleaned }
      } catch (err) {
        if (err instanceof ApiClientError && err.code !== 'backend_unavailable') {
          return { ok: false, error: err.message }
        }
        const savedCode = localStorage.getItem('qp_claimed_code')
        if (cleaned !== savedCode) {
          return { ok: false, error: 'Session code not found. Claim your ticket to start a new session.' }
        }
        const queueNumber = Number(localStorage.getItem('qp_queue_number'))
        const token = 'stu_resumed_' + cleaned
        const sid = localStorage.getItem(STUDENT_SESSION_KEY) || 'local-' + cleaned
        localStorage.setItem(STUDENT_TOKEN_KEY, token)
        setStudentToken(token)
        setStudentSessionId(sid)
        return { ok: true, token, sessionId: sid, queueNumber, code: cleaned }
      }
    },
    [demoSessionId, updateDemoSessionId],
  )

  const loginStaff = useCallback(
    async (code) => {
      const trimmed = code.trim()
      try {
        const res = await apiRequest('/api/auth/staff/login', {
          method: 'POST',
          body: { code: trimmed },
          demoSessionId,
        })
        if (res.demo_session_id) updateDemoSessionId(res.demo_session_id)
        localStorage.setItem(STAFF_TOKEN_KEY, res.token)
        if (res.demo_session_id ?? demoSessionId) {
          localStorage.setItem(AUTH_DEMO_SESSION_KEY, res.demo_session_id ?? demoSessionId)
        }
        setStaffToken(res.token)
        return { ok: true, token: res.token }
      } catch (err) {
        if (err instanceof ApiClientError && err.code !== 'backend_unavailable') {
          return { ok: false, error: err.message }
        }
        if (trimmed.toUpperCase() !== 'STAFF-DEMO' && trimmed.toUpperCase() !== 'DEMO-STAFF') {
          return { ok: false, error: 'Code not correct' }
        }
        const token = 'stf_local_demo'
        localStorage.setItem(STAFF_TOKEN_KEY, token)
        setStaffToken(token)
        return { ok: true, token }
      }
    },
    [demoSessionId, updateDemoSessionId],
  )

  const signOutStudent = useCallback(async () => {
    const tok = localStorage.getItem(STUDENT_TOKEN_KEY)
    if (tok && !tok.startsWith('stu_')) {
      apiRequest('/api/auth/logout', { method: 'POST', token: tok }).catch(() => {})
    }
    localStorage.removeItem(STUDENT_TOKEN_KEY)
    localStorage.removeItem(STUDENT_SESSION_KEY)
    setStudentToken(null)
    setStudentSessionId(null)
  }, [])

  const signOutStaff = useCallback(async () => {
    const tok = localStorage.getItem(STAFF_TOKEN_KEY)
    if (tok && !tok.startsWith('stf_')) {
      apiRequest('/api/auth/logout', { method: 'POST', token: tok }).catch(() => {})
    }
    localStorage.removeItem(STAFF_TOKEN_KEY)
    setStaffToken(null)
  }, [])

  return {
    studentToken,
    studentSessionId,
    staffToken,
    demoSessionId,
    updateDemoSessionId,
    claimTicket,
    resumeStudent,
    loginStaff,
    signOutStudent,
    signOutStaff,
  }
}
