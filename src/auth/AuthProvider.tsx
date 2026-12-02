import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AuthError, User } from '@supabase/supabase-js'
import type { ProfileRow, SchoolRow } from '../lib/database.types'
import { supabase, supabaseConfigurationError } from '../lib/supabase'
import { isValidUsername, normalizeUsername } from '../lib/username'

export type AuthStatus = 'loading' | 'signed_out' | 'student' | 'moderator' | 'onboarding' | 'profile_error' | 'unsupported_role' | 'configuration_error'
type OnboardingDetails = Pick<ProfileRow, 'username' | 'display_name' | 'preferred_subjects'> & {
  country: string
  academic_level: string
  school_id: string | null
}

interface AuthContextValue {
  status: AuthStatus
  user: User | null
  profile: ProfileRow | null
  schools: Pick<SchoolRow, 'id' | 'name' | 'country'>[]
  error: string | null
  signIn: (email: string, password: string) => Promise<void>
  signUp: (details: { email: string; password: string; username: string; displayName: string }) => Promise<'confirmation_required' | 'signed_in'>
  signOut: () => Promise<void>
  saveOnboarding: (profile: OnboardingDetails) => Promise<void>
  retry: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function friendlyAuthError(error: AuthError): string {
  const message = error.message.toLowerCase()
  if (message.includes('invalid login credentials')) return 'That email and password do not match. Check them and try again.'
  if (message.includes('email not confirmed')) return 'Confirm your email from the message Supabase sent, then sign in.'
  if (message.includes('password') && (message.includes('length') || message.includes('weak'))) return 'Choose a stronger password with at least 8 characters.'
  if (message.includes('already registered') || message.includes('already been registered')) return 'An account may already use that email. Try signing in instead.'
  if (message.includes('profiles_username_key') || (message.includes('duplicate key') && message.includes('username'))) return 'That username is already taken. Choose another one.'
  if (message.includes('rate limit') || message.includes('too many')) return 'There have been too many attempts. Wait a little and try again.'
  return 'We could not complete that request. Check your connection and try again.'
}

function isProfileComplete(profile: ProfileRow): boolean {
  return Boolean(profile.username.trim() && profile.display_name.trim() && profile.country?.trim() && profile.academic_level?.trim() && profile.preferred_subjects.length)
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(supabase ? 'loading' : 'configuration_error')
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<ProfileRow | null>(null)
  const [schools, setSchools] = useState<AuthContextValue['schools']>([])
  const [error, setError] = useState<string | null>(supabaseConfigurationError)
  const requestId = useRef(0)

  const resetSignedOut = useCallback(() => {
    requestId.current += 1
    setUser(null)
    setProfile(null)
    setSchools([])
    setError(null)
    setStatus('signed_out')
  }, [])

  const resolveToken = useCallback(async (id: number): Promise<string | null> => {
    if (!supabase) return supabaseConfigurationError

    setStatus('loading')
    setError(null)
    // Let the SDK restore or refresh the persisted session before validating its user.
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (id !== requestId.current) return null
    if (userError || !userData.user) {
      const invalidSession = userError?.name === 'AuthSessionMissingError' || userError?.status === 401 || userError?.status === 403
      if (invalidSession) {
        try {
          await supabase.auth.signOut({ scope: 'local' })
        } catch {
          // Clear the local application state even if the SDK cannot contact Supabase.
        }
        if (id === requestId.current) resetSignedOut()
        return 'Your session has expired. Please sign in again.'
      }
      const message = userError ? friendlyAuthError(userError) : 'We could not confirm your session. Please sign in again.'
      setUser(null)
      setProfile(null)
      setError(message)
      setStatus('profile_error')
      return message
    }

    setUser(userData.user)
    const { data: row, error: profileError } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_url, country, school_id, academic_level, preferred_subjects, role, xp, created_at')
      .eq('id', userData.user.id)
      .maybeSingle()
    if (id !== requestId.current) return null
    if (profileError) {
      const message = 'Your student profile could not be loaded. Check that the PeerSolve database migration is applied, then retry.'
      setProfile(null)
      setError(message)
      setStatus('profile_error')
      return message
    }
    if (!row) {
      const message = 'Your account is confirmed, but its student profile was not provisioned. The signup profile trigger must be installed; a profile will not be created from the browser.'
      setProfile(null)
      setError(message)
      setStatus('profile_error')
      return message
    }

    setProfile(row)
    if (row.role === 'moderator') {
      setError(null)
      setSchools([])
      setStatus('moderator')
      return null
    }
    if (row.role !== 'student') {
      setError('This student application is not enabled for this account role yet.')
      setStatus('unsupported_role')
      return 'This student application is not enabled for this account role yet.'
    }

    if (!isProfileComplete(row)) {
      const { data: schoolRows } = await supabase
        .from('schools')
        .select('id, name, country')
        .eq('verification_status', 'verified')
        .order('name')
      if (id !== requestId.current) return null
      setSchools(schoolRows ?? [])
      setStatus('onboarding')
    } else {
      setSchools([])
      setStatus('student')
    }
    return null
  }, [resetSignedOut])

  const retry = useCallback(async () => {
    if (!supabase) {
      setError(supabaseConfigurationError)
      setStatus('configuration_error')
      return
    }
    setStatus('loading')
    const id = ++requestId.current
    try {
      const { data, error: sessionError } = await supabase.auth.getSession()
      if (id !== requestId.current) return
      if (sessionError) {
        setError('We could not restore your session. Check your connection and retry.')
        setStatus('profile_error')
        return
      }
      if (!data.session) {
        resetSignedOut()
        return
      }
      await resolveToken(id)
    } catch {
      if (id !== requestId.current) return
      setError('We could not restore your session. Check your connection and retry.')
      setStatus('profile_error')
    }
  }, [resetSignedOut, resolveToken])

  useEffect(() => {
    if (!supabase) return
    let mounted = true
    const client = supabase
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (!mounted) return
      if (event === 'SIGNED_OUT' || !session) {
        resetSignedOut()
        return
      }
      const id = ++requestId.current
      setStatus('loading')
      // Defer network work so no Auth call runs inside the auth-state callback lock.
      window.setTimeout(() => {
        if (mounted && id === requestId.current) void resolveToken(id)
      }, 0)
    })

    const initialRequestId = ++requestId.current
    void client.auth.getSession().then(({ data, error: sessionError }) => {
      if (!mounted) return
      if (initialRequestId !== requestId.current) return
      if (sessionError) {
        setError('We could not restore your session. Check your connection and retry.')
        setStatus('profile_error')
      } else if (data.session) {
        void resolveToken(initialRequestId)
      } else {
        resetSignedOut()
      }
    }).catch(() => {
      if (!mounted || initialRequestId !== requestId.current) return
      setError('We could not restore your session. Check your connection and retry.')
      setStatus('profile_error')
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [resetSignedOut, resolveToken])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (signInError) throw new Error(friendlyAuthError(signInError))
    if (!data.session) throw new Error('Supabase did not create a session. Please try signing in again.')
    const id = ++requestId.current
    const resolutionError = await resolveToken(id)
    if (resolutionError) throw new Error(resolutionError)
  }, [resolveToken])

  const signUp = useCallback(async ({ email, password, username, displayName }: { email: string; password: string; username: string; displayName: string }) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    const normalizedUsername = normalizeUsername(username)
    if (!isValidUsername(normalizedUsername)) {
      throw new Error('Use 3–24 letters, numbers, or underscores for your username.')
    }
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { username: normalizedUsername, display_name: displayName.trim() } },
    })
    if (signUpError) throw new Error(friendlyAuthError(signUpError))
    if (!data.session) return 'confirmation_required'
    const id = ++requestId.current
    const resolutionError = await resolveToken(id)
    if (resolutionError) throw new Error(resolutionError)
    return 'signed_in'
  }, [resolveToken])

  const signOut = useCallback(async () => {
    if (!supabase) return
    // Sign out this browser session only. A best-effort remote refresh-token
    // revocation error does not undo the local sign-out.
    await supabase.auth.signOut({ scope: 'local' })
    resetSignedOut()
  }, [resetSignedOut])

  const saveOnboarding = useCallback(async (details: OnboardingDetails) => {
    if (!supabase || !user) throw new Error('Your session has expired. Please sign in again.')
    const normalizedUsername = normalizeUsername(details.username)
    if (!isValidUsername(normalizedUsername)) {
      throw new Error('Use 3–24 letters, numbers, or underscores for your username.')
    }
    const { data, error: updateError } = await supabase
      .from('profiles')
      .update({
        username: normalizedUsername,
        display_name: details.display_name.trim(),
        country: details.country.trim(),
        academic_level: details.academic_level.trim(),
        preferred_subjects: details.preferred_subjects,
        school_id: details.school_id,
      })
      .eq('id', user.id)
      .select('id, username, display_name, avatar_url, country, school_id, academic_level, preferred_subjects, role, xp, created_at')
      .single()
    if (updateError) {
      const message = updateError.message.toLowerCase().includes('username')
        ? 'That username is already taken. Choose another one.'
        : 'We could not save your profile. Check the database setup and try again.'
      throw new Error(message)
    }
    setProfile(data)
    setSchools([])
    setStatus(data.role === 'student' ? 'student' : 'unsupported_role')
  }, [user])

  const value = useMemo<AuthContextValue>(() => ({
    status, user, profile, schools, error,
    signIn, signUp, signOut, saveOnboarding, retry,
  }), [status, user, profile, schools, error, signIn, signUp, signOut, saveOnboarding, retry])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
