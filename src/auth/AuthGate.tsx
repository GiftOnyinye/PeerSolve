import { useEffect, useState } from 'react'
import { ArrowRight, BookOpen, Check, Eye, EyeOff, GraduationCap, LoaderCircle, LockKeyhole, LogOut, Mail, ShieldCheck, Sparkles, UserRound, Users } from 'lucide-react'
import App from '../App'
import type { ProfileRow } from '../lib/database.types'
import { AuthProvider, useAuth } from './AuthProvider'

const subjects = ['Mathematics', 'Physics', 'Chemistry', 'Biology', 'Computer Science']

export default function AuthGate() {
  return <AuthProvider><AuthGateContent /></AuthProvider>
}

function AuthGateContent() {
  const auth = useAuth()
  const [signOutError, setSignOutError] = useState('')
  const [callbackError, setCallbackError] = useState('')

  useEffect(() => {
    const url = new URL(window.location.href)
    const hasAuthError = url.searchParams.has('error') || url.searchParams.has('error_code') || url.hash.includes('error=')
    if (hasAuthError) {
      setCallbackError('This link is invalid, expired, or already used. Request a fresh confirmation or password reset link.')
      window.history.replaceState({}, document.title, url.pathname)
    }
  }, [])

  async function safeSignOut() {
    setSignOutError('')
    try {
      await auth.signOut()
    } catch {
      setSignOutError('We could not sign out. Check your connection and retry.')
    }
  }

  if (auth.status === 'loading') {
    return <div className="auth-loading"><div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div><LoaderCircle size={25} className="auth-spinner"/><p>Checking your student session…</p></div>
  }
  if (auth.status === 'configuration_error') return <AuthScreen configurationError={auth.error} />
  if (auth.status === 'email_unconfirmed' && auth.user?.email) return <ConfirmationPending email={auth.user.email} />
  if (auth.user && auth.isPasswordRecovery) return <ResetPassword />
  if (auth.status === 'signed_out') return <AuthScreen callbackError={callbackError || auth.error || (window.location.pathname === '/auth/reset-password' ? 'Your reset link is invalid, expired, or already used. Request a new password reset link.' : '')} />
  if (auth.status === 'onboarding' && auth.profile) return <Onboarding profile={auth.profile} />
  if (auth.status === 'student' || auth.status === 'moderator') return <App />

  return <div className="auth-state-page"><div className="auth-state-card"><span className="auth-state-icon"><ShieldCheck size={21}/></span><h1>We couldn’t open your student space</h1><p>{auth.error ?? 'Your account is not available for student access.'}</p>{signOutError && <div className="auth-error" role="alert">{signOutError}</div>}<div className="auth-state-actions"><button className="primary-button" onClick={() => void auth.retry()}>Try again <ArrowRight size={15}/></button><button className="auth-secondary" onClick={() => void safeSignOut()}>Sign out <LogOut size={14}/></button></div><span className="auth-privacy"><LockKeyhole size={13}/> Your account email stays private</span></div></div>
}

function AuthScreen({ configurationError, callbackError = '' }: { configurationError?: string | null; callbackError?: string }) {
  const { signIn, signUp, requestPasswordReset, resendConfirmation } = useAuth()
  const [mode, setMode] = useState<'sign_in' | 'sign_up' | 'forgot' | 'confirmation_pending'>('sign_in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [confirmationNeeded, setConfirmationNeeded] = useState(false)
  const [resendSubmitting, setResendSubmitting] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setTimeout(() => setResendCooldown(value => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  useEffect(() => { if (callbackError) setError(callbackError) }, [callbackError])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    setConfirmationNeeded(false)
    setSubmitting(true)
    try {
      if (mode === 'sign_in') {
        await signIn(email, password)
      } else if (mode === 'sign_up') {
        const result = await signUp({ email, password, username, displayName })
        if (result === 'confirmation_required') {
          setMode('confirmation_pending')
          setPassword('')
        }
      } else {
        await requestPasswordReset(email)
        setMessage('If an account can receive a reset link at that address, an email is on its way. Check your inbox and spam folder.')
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'We could not complete that request. Try again.'
      setError(message)
      setConfirmationNeeded(message.toLowerCase().includes('confirm your email'))
    } finally {
      setSubmitting(false)
    }
  }

  async function resendAfterLogin() {
    setResendSubmitting(true)
    setError('')
    try {
      await resendConfirmation(email)
      setMessage('If that address has a pending account, a fresh confirmation email has been sent.')
      setConfirmationNeeded(false)
      setResendCooldown(60)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not resend the confirmation email. Try again later.')
    } finally { setResendSubmitting(false) }
  }

  return <main className="auth-page">
    <section className="auth-panel">
      <div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div>
      <div className="auth-copy"><span className="eyebrow"><Sparkles size={13}/> LEARN TOGETHER. SOLVE SMARTER.</span><h1>{mode === 'sign_in' ? 'Good to have you back.' : mode === 'sign_up' ? 'Your next breakthrough starts here.' : mode === 'confirmation_pending' ? 'One quick step to join.' : 'Reset your password.'}</h1><p>{mode === 'sign_in' ? 'Sign in to pick up where your learning left off.' : mode === 'sign_up' ? 'Join students who help each other understand the hard parts.' : mode === 'confirmation_pending' ? 'Confirm your email to activate your student account.' : 'We’ll email you a secure link to choose a new password.'}</p></div>
      <div className="auth-form-card">
        {configurationError ? <div className="auth-config-warning"><span><LockKeyhole size={17}/></span><div><b>Connect your Supabase project</b><p>{configurationError}</p><small>Copy <code>.env.example</code> to <code>.env</code>, add your project URL and publishable key, then restart the dev server. Never use a service-role or secret key here.</small></div></div> : <>
          {mode !== 'forgot' && mode !== 'confirmation_pending' && <div className="auth-tabs"><button type="button" disabled={submitting} className={mode === 'sign_in' ? 'selected' : ''} onClick={() => { setMode('sign_in'); setError(''); setMessage(''); setConfirmationNeeded(false) }}>Sign in</button><button type="button" disabled={submitting} className={mode === 'sign_up' ? 'selected' : ''} onClick={() => { setMode('sign_up'); setError(''); setMessage(''); setConfirmationNeeded(false) }}>Create account</button></div>}
          {mode === 'confirmation_pending' ? <ConfirmationPending email={email} inline onBack={() => { setMode('sign_in'); setError('') }} /> : <>
          {message && <div className="auth-notice" role="status" aria-live="polite"><Mail size={16}/><p>{message}</p></div>}
          <form className="auth-form" onSubmit={submit}>
            {mode === 'sign_up' && <>
              <label>Display name<div className="auth-input"><UserRound size={16}/><input required autoComplete="name" maxLength={60} value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="e.g. Gift Okafor"/></div></label>
              <label>Username<div className="auth-input"><span className="username-at">@</span><input required autoComplete="username" minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}" value={username} onChange={e => setUsername(e.target.value)} placeholder="gifto"/></div><small>3–24 letters, numbers, or underscores.</small></label>
            </>}
            <label>Email address<div className="auth-input"><Mail size={16}/><input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/></div></label>
            {mode !== 'forgot' && <label>Password<div className="auth-input"><LockKeyhole size={16}/><input required type={showPassword ? 'text' : 'password'} autoComplete={mode === 'sign_in' ? 'current-password' : 'new-password'} minLength={mode === 'sign_up' ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === 'sign_in' ? 'Your password' : 'At least 8 characters'}/><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div>{mode === 'sign_up' && <small>Use at least 8 characters.</small>}</label>}
            {error && <div className="auth-error" role="alert">{error}</div>}
            {confirmationNeeded && mode === 'sign_in' && <button className="auth-text-button" type="button" onClick={() => void resendAfterLogin()} disabled={resendSubmitting || resendCooldown > 0}>{resendSubmitting ? 'Sending confirmation…' : resendCooldown ? `Try again in ${resendCooldown}s` : 'Resend confirmation email'}</button>}
            <button className="primary-button auth-submit" type="submit" disabled={submitting}>{submitting ? <><LoaderCircle size={16} className="auth-spinner"/> Please wait…</> : <>{mode === 'sign_in' ? 'Sign in to PeerSolve' : mode === 'sign_up' ? 'Create student account' : 'Send password reset link'} <ArrowRight size={16}/></>}</button>
          </form>
          {mode === 'sign_in' && <button className="auth-text-button forgot-password" type="button" onClick={() => { setMode('forgot'); setError(''); setMessage('') }}>Forgot password?</button>}
          {mode === 'forgot' && <button className="auth-text-button forgot-password" type="button" onClick={() => { setMode('sign_in'); setError(''); setMessage(''); setConfirmationNeeded(false) }}>Back to sign in</button>}
          <div className="auth-privacy"><ShieldCheck size={14}/> Your email is private and never shown on your profile.</div>
          </>}
        </>}
      </div>
      <p className="auth-footer">By continuing, you agree to use PeerSolve to learn and help respectfully.</p>
    </section>
    <aside className="auth-aside"><div className="auth-aside-content"><div className="auth-aside-mark"><BookOpen size={22}/></div><span className="auth-aside-kicker">A BETTER WAY THROUGH THE TOUGH ONES</span><h2>Stuck on a question?<br/><em>Get a student-powered explanation.</em></h2><p>Ask classmates who’ve just figured it out. Share the reasoning. Make the next hard question feel easier.</p><div className="auth-aside-perks"><span><Check size={15}/> Step-by-step explanations</span><span><Check size={15}/> Earn XP by helping others</span><span><Check size={15}/> A safer, school-centered community</span></div><div className="auth-aside-quote"><span className="quote-avatars"><i>AO</i><i>TK</i><i>FN</i></span><span>Learn together.<br/><b>Solve smarter.</b></span><Users size={17}/></div></div></aside>
  </main>
}

function ConfirmationPending({ email, inline = false, onBack }: { email: string; inline?: boolean; onBack?: () => void }) {
  const { resendConfirmation } = useAuth()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown(value => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  async function resend() {
    setSubmitting(true)
    setError('')
    try {
      await resendConfirmation(email)
      setSent(true)
      setCooldown(60)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not resend the confirmation email. Try again later.')
    } finally { setSubmitting(false) }
  }

  const content = <><div className="auth-state-icon"><Mail size={20}/></div><h2>Confirm your email</h2><p>We sent a confirmation link to <b>{email}</b>. Open it in this browser to activate your account. If the message is missing, check spam.</p>{sent && <div className="auth-notice" role="status">If that address has a pending account, a fresh confirmation email has been sent.</div>}{error && <div className="auth-error" role="alert">{error}</div>}<button className="primary-button auth-submit" type="button" onClick={() => void resend()} disabled={submitting || cooldown > 0}>{submitting ? 'Sending…' : cooldown ? `Resend available in ${cooldown}s` : 'Resend confirmation email'}</button>{onBack && <button className="auth-text-button" type="button" onClick={onBack}>Back to sign in</button>}</>
  return inline ? <div className="confirmation-inline">{content}</div> : <main className="auth-state-page"><section className="auth-state-card">{content}</section></main>
}

function ResetPassword() {
  const { updatePassword, finishPasswordRecovery, signOut } = useAuth()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (password.length < 8) { setError('Use a password with at least 8 characters.'); return }
    if (password !== confirmPassword) { setError('Those passwords do not match.'); return }
    setSubmitting(true)
    try { await updatePassword(password); setComplete(true) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'We could not update your password. Request a fresh reset link and try again.') }
    finally { setSubmitting(false) }
  }

  return <main className="auth-state-page"><section className="auth-state-card reset-password-card"><div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div><span className="auth-state-icon"><LockKeyhole size={20}/></span><h1>{complete ? 'Password updated' : 'Choose a new password'}</h1>{complete ? <><p>Your password has been changed. You can continue to your student space.</p><button className="primary-button auth-submit" type="button" onClick={finishPasswordRecovery}>Continue to PeerSolve <ArrowRight size={15}/></button></> : <form className="auth-form reset-form" onSubmit={submit}><p>Use at least 8 characters and enter it twice to confirm.</p><label>New password<div className="auth-input"><LockKeyhole size={16}/><input required minLength={8} autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}/><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label><label>Confirm new password<div className="auth-input"><LockKeyhole size={16}/><input required minLength={8} autoComplete="new-password" type={showPassword ? 'text' : 'password'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)}/></div></label>{error && <div className="auth-error" role="alert">{error}</div>}<button className="primary-button auth-submit" type="submit" disabled={submitting}>{submitting ? 'Updating password…' : 'Update password'}</button><button className="auth-text-button" type="button" onClick={() => void signOut().catch(() => setError('Could not end the recovery session. Try again.'))}>Cancel and sign out</button></form>}</section></main>
}

function Onboarding({ profile }: { profile: ProfileRow }) {
  const { schools, saveOnboarding, signOut } = useAuth()
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [username, setUsername] = useState(profile.username)
  const [country, setCountry] = useState(profile.country ?? '')
  const [level, setLevel] = useState(profile.academic_level ?? '')
  const [schoolId, setSchoolId] = useState(profile.school_id ?? '')
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>(profile.preferred_subjects)
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function toggleSubject(subject: string) {
    setSelectedSubjects(current => current.includes(subject) ? current.filter(value => value !== subject) : [...current, subject])
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!selectedSubjects.length) {
      setError('Choose at least one subject you enjoy or want help with.')
      return
    }
    setSubmitting(true)
    try {
      await saveOnboarding({
        username: username.trim().toLowerCase(),
        display_name: displayName.trim(),
        country,
        academic_level: level,
        preferred_subjects: selectedSubjects,
        school_id: schoolId || null,
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not save your profile. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    setSignOutError('')
    try {
      await signOut()
    } catch {
      setSignOutError('We could not sign out. Check your connection and retry.')
    }
  }

  return <main className="onboarding-page"><div className="onboarding-card"><div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div><span className="eyebrow"><GraduationCap size={14}/> YOUR STUDENT PROFILE</span><h1>Let’s get to know your learning style.</h1><p className="onboarding-lede">A few details help us find the right questions and community for you.</p><form className="onboarding-form" onSubmit={submit}>
    <div className="onboarding-row"><label>Display name<input required maxLength={60} value={displayName} onChange={e => setDisplayName(e.target.value)}/></label><label>Username<input required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}" value={username} onChange={e => setUsername(e.target.value)}/></label></div>
    <div className="onboarding-row"><label>Country<input required maxLength={80} value={country} onChange={e => setCountry(e.target.value)} placeholder="e.g. Nigeria"/></label><label>Academic level<select required value={level} onChange={e => setLevel(e.target.value)}><option value="">Choose your level</option><option>Junior secondary</option><option>Senior secondary</option><option>Year 7</option><option>Year 8</option><option>Year 9</option><option>Year 10</option><option>Year 11</option><option>Year 12</option><option>University</option><option>Other</option></select></label></div>
    <label>School community <span className="field-hint">Only verified school communities appear here. You can skip this for now.</span><select value={schoolId} onChange={e => setSchoolId(e.target.value)}><option value="">Skip school for now</option>{schools.map(school => <option value={school.id} key={school.id}>{school.name} · {school.country}</option>)}</select></label>
    <fieldset className="subject-picker"><legend>Subjects you’re interested in <span>Choose at least one</span></legend><div>{subjects.map(subject => <button type="button" key={subject} aria-pressed={selectedSubjects.includes(subject)} className={selectedSubjects.includes(subject) ? 'subject-choice chosen' : 'subject-choice'} onClick={() => toggleSubject(subject)}>{selectedSubjects.includes(subject) && <Check size={13}/>} {subject}</button>)}</div></fieldset>
    {error && <div className="auth-error" role="alert">{error}</div>}{signOutError && <div className="auth-error" role="alert">{signOutError}</div>}
    <button className="primary-button auth-submit" disabled={submitting}>{submitting ? <><LoaderCircle size={16} className="auth-spinner"/> Saving your profile…</> : <>Continue to PeerSolve <ArrowRight size={16}/></>}</button>
  </form><div className="onboarding-bottom"><span><LockKeyhole size={13}/> Your email stays private.</span><button type="button" onClick={() => void handleSignOut()}>Sign out</button></div></div></main>
}
