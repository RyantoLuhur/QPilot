import { useEffect } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { queuePilotTheme } from './theme/queuePilotTheme.js'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { useAuthAndSession } from './hooks/useAuthAndSession.js'
import { useRouter, sanitizeNextPath } from './router.jsx'
import { LandingPage } from './pages/LandingPage.jsx'
import { StudentLoginPage } from './pages/StudentLoginPage.jsx'
import { StaffLoginPage } from './pages/StaffLoginPage.jsx'
import { StudentPage } from './pages/StudentPage.jsx'
import { StaffPage } from './pages/StaffPage.jsx'
import { DemoPage } from './pages/DemoPage.jsx'

function App() {
  const { pathname, search, navigate } = useRouter()
  const {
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
  } = useAuthAndSession()

  const params = new URLSearchParams(search)
  const reason = params.get('reason')
  const nextParam = params.get('next')

  useEffect(() => {
    if (pathname === '/student') {
      if (!studentToken && staffToken) {
        navigate('/staff', { replace: true })
      } else if (!studentToken) {
        navigate('/student/login?next=/student', { replace: true })
      }
    } else if (pathname === '/staff') {
      if (!staffToken && studentToken) {
        navigate('/staff/login?reason=staff-only&next=/staff', { replace: true })
      } else if (!staffToken) {
        navigate('/staff/login?next=/staff', { replace: true })
      }
    } else if (pathname === '/student/login' && studentToken) {
      navigate(sanitizeNextPath(nextParam, '/student', '/student'), { replace: true })
    } else if (pathname === '/staff/login' && staffToken) {
      navigate(sanitizeNextPath(nextParam, '/staff', '/staff'), { replace: true })
    }
  }, [pathname, studentToken, staffToken, nextParam, navigate])

  const renderPage = () => {
    if (pathname === '/student/login') {
      return (
        <StudentLoginPage
          reason={reason}
          onClaim={async (code) => {
            const res = await claimTicket(code)
            if (res.ok) {
              navigate(sanitizeNextPath(nextParam, '/student', '/student'))
            }
            return res
          }}
          onResume={async (code) => {
            const res = await resumeStudent(code)
            if (res.ok) {
              navigate(sanitizeNextPath(nextParam, '/student', '/student'))
            }
            return res
          }}
          onBack={() => navigate('/')}
        />
      )
    }

    if (pathname === '/staff/login') {
      return (
        <StaffLoginPage
          reason={reason}
          onLogin={async (code) => {
            const res = await loginStaff(code)
            if (res.ok) {
              navigate(sanitizeNextPath(nextParam, '/staff', '/staff'))
            }
            return res
          }}
          onBack={() => navigate('/')}
        />
      )
    }

    if (pathname === '/student' && studentToken) {
      return (
        <StudentPage
          studentToken={studentToken}
          studentSessionId={studentSessionId}
          demoSessionId={demoSessionId}
          onSignOut={() => {
            signOutStudent()
            navigate('/student/login')
          }}
          onHome={() => navigate('/')}
        />
      )
    }

    if (pathname === '/staff' && staffToken) {
      return (
        <StaffPage
          staffToken={staffToken}
          demoSessionId={demoSessionId}
          onSignOut={() => {
            signOutStaff()
            navigate('/staff/login')
          }}
          onHome={() => navigate('/')}
        />
      )
    }

    if (pathname === '/demo') {
      return (
        <DemoPage
          demoSessionId={demoSessionId}
          onDemoSessionId={updateDemoSessionId}
          onBack={() => navigate('/')}
        />
      )
    }

    return (
      <LandingPage
        studentToken={studentToken}
        staffToken={staffToken}
        onNavigate={(to) => navigate(to)}
      />
    )
  }

  return (
    <Theme theme={queuePilotTheme} mode="light">
      <Layout
        content={
          <LayoutContent role="main" padding={0}>
            {renderPage()}
          </LayoutContent>
        }
      />
    </Theme>
  )
}

export default App
