/* global process */
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The student share link must point at one stable origin. On Vercel, preview and
// deployment URLs have their own localStorage, so a link made there would start a
// different demo queue. Prefer an explicit override, then the project's production
// domain, then whatever origin the app is served from (localhost in dev).
const publicSiteUrl =
  process.env.VITE_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : '')

export default defineConfig({
  plugins: [react()],
  define: {
    __PUBLIC_SITE_URL__: JSON.stringify(publicSiteUrl),
  },
})
