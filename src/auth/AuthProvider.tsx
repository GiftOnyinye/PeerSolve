import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AuthError, User } from '@supabase/supabase-js'
import type { ProfileRow, SchoolRow } from '../lib/database.types'
import { supabase, supabaseConfigurationError } from '../lib/supabase'
import { isValidUsername, normalizeUsername } from '../lib/username'

export type AuthStatus = 'loading' | 'signed_out' | 'email_unconfirmed' | 'student' | 'moderator' | 'onboarding' | 'profile_error' | 'unsupported_role' | 'configuration_error'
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
  isPasswordRecovery: boolean
  signIn: (email: string, password: string) => Promise<void>
  signUp: (details: { email: string; password: string; username: string; displayName: string }) => Promise<'confirmation_required' | 'signed_in'>
  resendConfirmation: (email: string) => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  finishPasswordRecovery: () => void
  signOut: () => Promise<void>
  saveOnboarding: (profile: OnboardingDetails) => Promise<void>
  retry: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function friendlyAuthError(error: AuthError): string {
  const message = error.message.toLowerCase()
  if (error.code === 'same_password' || message.includes('same as the current password') || message.includes('different from the old password')) {
    return 'Choose a new password that is different from your current password.'
  }
  if (error.code === 'weak_password') return 'Choose a stronger password with at least 8 characters.'
  if (error.name === 'AuthSessionMissingError' || ['otp_expired', 'invalid_token', 'session_not_found'].includes(error.code ?? '')) {
    return 'Your reset link has expired or was already used. Request a fresh password reset link.'
  }
  if (message.includes('invalid login credentials')) return 'That email and password do not match. Check them and try again.'
  if (message.includes('email not confirmed')) return 'Confirm your email from the message Supabase sent, then sign in.'
  if (message.includes('password') && (message.includes('length') || message.includes('weak'))) return 'Choose a stronger password with at least 8 characters.'
  if (message.includes('already registered') || message.includes('already been registered')) return 'We could not create an account with those details. Check the fields and try again.'
  if (message.includes('profiles_username_key') || message.includes('profiles_username_case_insensitive_uidx') || (message.includes('duplicate key') && message.includes('username'))) return 'That username is already taken. Choose another one.'
  if (message.includes('rate limit') || message.includes('too many')) return 'There have been too many attempts. Wait a little and try again.'
  if (error.status === undefined || error.status >= 500) return 'The authentication service could not complete the request. Please try again shortly.'
  return 'We could not complete that request. Check your connection and try again.'
}

function isProfileComplete(profile: ProfileRow): boolean {
  return Boolean(profile.username.trim() && profile.display_name.trim() && profile.country?.trim() && profile.academic_level?.trim() && profile.preferred_subjects.length)
}

const recoveryStorageKey = 'peersolve.password-recovery'

function authRedirect(path: '/auth/confirm' | '/auth/reset-password'): string {
  return new URL(path, window.location.origin).toString()
}

function readRecoveryMarker(): boolean {
  try { return window.sessionStorage.getItem(recoveryStorageKey) === '1' } catch { return false }
}

function setRecoveryMarker(enabled: boolean): void {
  try {
    if (enabled) window.sessionStorage.setItem(recoveryStorageKey, '1')
    else window.sessionStorage.removeItem(recoveryStorageKey)
  } catch { /* Recovery remains available for the current in-memory session. */ }
}

function normalizedEmail(email: string): string {
  return email.trim().toLowerCase()
}

function validateEmail(email: string): void {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail(email))) {
    throw new Error('Enter a valid email address.')
  }
}

function validatePassword(password: string): void {
  if (password.length < 8) throw new Error('Use a password with at least 8 characters.')
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(supabase ? 'loading' : 'configuration_error')
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<ProfileRow | null>(null)
  const [schools, setSchools] = useState<AuthContextValue['schools']>([])
  const [error, setError] = useState<string | null>(supabaseConfigurationError)
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() => (
    window.location.pathname === '/auth/reset-password'
    && readRecoveryMarker()
  ))
  const requestId = useRef(0)

  const resetSignedOut = useCallback((notice: string | null = null) => {
    requestId.current += 1
    setUser(null)
    setProfile(null)
    setSchools([])
    setError(notice)
    setIsPasswordRecovery(false)
    setRecoveryMarker(false)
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
        if (id === requestId.current) resetSignedOut('Your session has expired. Please sign in again.')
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
    if (!userData.user.email_confirmed_at) {
      setProfile(null)
      setError('Confirm your email before using PeerSolve. You can request a fresh confirmation message below.')
      setStatus('email_unconfirmed')
      return null
    }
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
      const { data: schoolRows, error: schoolsError } = await supabase
        .from('schools')
        .select('id, name, country')
        .eq('verification_status', 'verified')
        .order('name')
      if (id !== requestId.current) return null
      if (schoolsError) {
        setError('We could not load verified school options. Check your connection and retry.')
        setStatus('profile_error')
        return 'We could not load verified school options. Check your connection and retry.'
      }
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
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true)
        setRecoveryMarker(true)
        window.history.replaceState({}, document.title, window.location.pathname)
      }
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
    validateEmail(email)
    if (!password) throw new Error('Enter your password.')
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: normalizedEmail(email), password })
    if (signInError) throw new Error(friendlyAuthError(signInError))
    if (!data.session) throw new Error('Supabase did not create a session. Please try signing in again.')
    const id = ++requestId.current
    const resolutionError = await resolveToken(id)
    if (resolutionError) throw new Error(resolutionError)
  }, [resolveToken])

  const signUp = useCallback(async ({ email, password, username, displayName }: { email: string; password: string; username: string; displayName: string }) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    validateEmail(email)
    validatePassword(password)
    if (!displayName.trim()) throw new Error('Enter a display name.')
    const normalizedUsername = normalizeUsername(username)
    if (!isValidUsername(normalizedUsername)) {
      throw new Error('Use 3–24 letters, numbers, or underscores for your username.')
    }
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: normalizedEmail(email),
      password,
      options: { emailRedirectTo: authRedirect('/auth/confirm'), data: { username: normalizedUsername, display_name: displayName.trim() } },
    })
    if (signUpError) throw new Error(friendlyAuthError(signUpError))
    if (!data.session) return 'confirmation_required'
    const id = ++requestId.current
    const resolutionError = await resolveToken(id)
    if (resolutionError) throw new Error(resolutionError)
    return 'signed_in'
  }, [resolveToken])

  const resendConfirmation = useCallback(async (email: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    validateEmail(email)
    const { error: resendError } = await supabase.auth.resend({
      type: 'signup',
      email: normalizedEmail(email),
      options: { emailRedirectTo: authRedirect('/auth/confirm') },
    })
    if (resendError) throw new Error(friendlyAuthError(resendError))
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    validateEmail(email)
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail(email), {
      redirectTo: authRedirect('/auth/reset-password'),
    })
    if (resetError) throw new Error(friendlyAuthError(resetError))
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) throw new Error(supabaseConfigurationError ?? 'Supabase is not configured.')
    validatePassword(password)
    const { data, error: updateError } = await supabase.auth.updateUser({ password })
    if (updateError || !data.user) {
      throw new Error(updateError ? friendlyAuthError(updateError) : 'Your session expired. Request a new password reset link.')
    }
  }, [])

  const finishPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false)
    setRecoveryMarker(false)
    window.history.replaceState({}, document.title, '/')
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    // Clear the local protected state even if Supabase cannot revoke this session remotely.
    let signOutFailure: Error | null = null
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) signOutFailure = signOutError
    } catch (caught) {
      signOutFailure = caught instanceof Error ? caught : new Error('Sign-out request failed.')
    } finally {
      resetSignedOut(signOutFailure ? 'This browser was signed out, but the auth server did not confirm the request. Check your connection before signing in again.' : null)
    }
    if (signOutFailure) throw signOutFailure
  }, [resetSignedOut])

  const saveOnboarding = useCallback(async (details: OnboardingDetails) => {
    if (!supabase || !user) throw new Error('Your session has expired. Please sign in again.')
    if (!details.display_name.trim() || !details.country.trim() || !details.academic_level.trim() || !details.preferred_subjects.length) {
      throw new Error('Complete your display name, country, academic level, and at least one subject.')
    }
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
    status, user, profile, schools, error, isPasswordRecovery,
    signIn, signUp, resendConfirmation, requestPasswordReset, updatePassword, finishPasswordRecovery, signOut, saveOnboarding, retry,
  }), [status, user, profile, schools, error, isPasswordRecovery, signIn, signUp, resendConfirmation, requestPasswordReset, updatePassword, finishPasswordRecovery, signOut, saveOnboarding, retry])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
