import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const distDir = resolve('dist')
const indexHtml = resolve(distDir, 'index.html')

const routes = [
  'student',
  'student/login',
  'staff',
  'staff/login',
  'demo',
]

for (const route of routes) {
  const targetDir = resolve(distDir, route)
  mkdirSync(targetDir, { recursive: true })
  copyFileSync(indexHtml, resolve(targetDir, 'index.html'))
}

console.log('Copied SPA index.html to routes:', routes.join(', '))
