import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

function isPublicSupabaseKey(value: string): boolean {
  if (value.startsWith('sb_publishable_')) return true
  const payload = value.split('.')[1]
  if (!payload) return false
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
    return JSON.parse(decoded).role === 'anon'
  } catch {
    return false
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const secretLikeVariable = Object.entries(env).find(([name, value]) =>
    value && /(service[_-]?role|secret|private|admin)/i.test(name),
  )
  if (secretLikeVariable) {
    throw new Error(`Refusing to bundle secret-like environment variable ${secretLikeVariable[0]}. Remove it from VITE_ configuration.`)
  }

  const apiKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  const isExamplePlaceholder = apiKey === 'sb_publishable_replace_with_your_project_key'
  if (apiKey && !isExamplePlaceholder && !isPublicSupabaseKey(apiKey)) {
    throw new Error('Refusing to bundle an invalid or privileged Supabase key. Use a publishable key or legacy anon key.')
  }

  return { plugins: [react()] }
})
