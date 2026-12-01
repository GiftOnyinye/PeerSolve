import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''

function isAllowedBrowserKey(value: string): boolean {
  if (value.startsWith('sb_publishable_')) return true

  // Accept legacy JWT anon keys, but reject service_role and other privileged JWTs.
  const payload = value.split('.')[1]
  if (!payload) return false
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = globalThis.atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))
    return JSON.parse(decoded).role === 'anon'
  } catch {
    return false
  }
}

function getConfigurationError(): string | null {
  if (!url || !apiKey || url.includes('your-project-ref') || apiKey.includes('replace_with_your_project_key')) {
    return 'Supabase is not configured. Copy .env.example to .env and add your project URL and publishable key.'
  }

  try {
    const parsed = new URL(url)
    const localDevelopment = ['localhost', '127.0.0.1'].includes(parsed.hostname)
    if (parsed.protocol !== 'https:' && !(localDevelopment && parsed.protocol === 'http:')) {
      return 'The Supabase project URL must use HTTPS (HTTP is allowed for localhost only).'
    }
  } catch {
    return 'The Supabase project URL is not valid. Check VITE_SUPABASE_URL in your .env file.'
  }

  if (!isAllowedBrowserKey(apiKey)) {
    return 'Use a Supabase publishable key or legacy anon key. Secret and service-role keys are not allowed in browser configuration.'
  }
  return null
}

export const supabaseConfigurationError = getConfigurationError()

export const supabase = supabaseConfigurationError
  ? null
  : createClient<Database>(url, apiKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
