/* global __PUBLIC_SITE_URL__ */

// Last-resort production origin, used when a Vercel deployment URL was built
// without VERCEL_PROJECT_PRODUCTION_URL. Preview/deployment hosts have their own
// localStorage, so sharing from them would start a separate demo queue.
const PRODUCTION_SITE_URL = 'https://qpilot-henna.vercel.app'
const PRODUCTION_HOSTNAME = 'qpilot-henna.vercel.app'

function configuredSiteUrl() {
  try {
    return typeof __PUBLIC_SITE_URL__ === 'string' ? __PUBLIC_SITE_URL__ : ''
  } catch {
    return ''
  }
}

function isDeploymentHost(hostname) {
  return hostname.endsWith('.vercel.app') && hostname !== PRODUCTION_HOSTNAME
}

/**
 * Origin used when sharing a queue. Falls back to the current origin for local
 * dev. On Vercel this resolves to the production domain so a staff member on a
 * preview/deployment URL never hands out a link that starts a separate demo queue.
 */
export function getShareOrigin() {
  const configured = configuredSiteUrl().replace(/\/+$/, '')
  if (configured) return configured
  if (isDeploymentHost(window.location.hostname)) return PRODUCTION_SITE_URL
  return window.location.origin
}

export function buildStudentJoinUrl(demoSessionId) {
  const base = `${getShareOrigin()}/student/login`
  return demoSessionId ? `${base}?demo=${encodeURIComponent(demoSessionId)}` : base
}
