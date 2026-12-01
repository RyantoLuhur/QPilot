import { useState, useEffect, useCallback } from 'react'

export function useRouter() {
  const [location, setLocation] = useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }))

  useEffect(() => {
    const onPopState = () => {
      setLocation({
        pathname: window.location.pathname,
        search: window.location.search,
      })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const navigate = useCallback((to, { replace = false } = {}) => {
    if (to === window.location.pathname + window.location.search) return
    if (replace) {
      window.history.replaceState(null, '', to)
    } else {
      window.history.pushState(null, '', to)
    }
    setLocation({
      pathname: window.location.pathname,
      search: window.location.search,
    })
  }, [])

  return {
    pathname: location.pathname,
    search: location.search,
    navigate,
  }
}

export function sanitizeNextPath(nextPath, rolePrefix, fallback) {
  if (!nextPath || !nextPath.startsWith(rolePrefix)) return fallback
  return nextPath
}
