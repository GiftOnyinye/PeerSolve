import { useState } from 'react'
import { ArrowRight, BookOpen, Check, GraduationCap, LoaderCircle, LockKeyhole, LogOut, Mail, ShieldCheck, Sparkles, UserRound, Users } from 'lucide-react'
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
  if (auth.status === 'signed_out') return <AuthScreen />
  if (auth.status === 'onboarding' && auth.profile) return <Onboarding profile={auth.profile} />
  if (auth.status === 'student' || auth.status === 'moderator') return <App />

  return <div className="auth-state-page"><div className="auth-state-card"><span className="auth-state-icon"><ShieldCheck size={21}/></span><h1>We couldn’t open your student space</h1><p>{auth.error ?? 'Your account is not available for student access.'}</p>{signOutError && <div className="auth-error" role="alert">{signOutError}</div>}<div className="auth-state-actions"><button className="primary-button" onClick={() => void auth.retry()}>Try again <ArrowRight size={15}/></button><button className="auth-secondary" onClick={() => void safeSignOut()}>Sign out <LogOut size={14}/></button></div><span className="auth-privacy"><LockKeyhole size={13}/> Your account email stays private</span></div></div>
}

function AuthScreen({ configurationError }: { configurationError?: string | null }) {
  const { signIn, signUp } = useAuth()
  const [mode, setMode] = useState<'sign_in' | 'sign_up'>('sign_in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    setSubmitting(true)
    try {
      if (mode === 'sign_in') {
        await signIn(email, password)
      } else {
        const result = await signUp({ email, password, username, displayName })
        if (result === 'confirmation_required') {
          setMessage('Check your inbox for a confirmation link. After confirming your email, come back here and sign in.')
          setMode('sign_in')
          setPassword('')
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not complete that request. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return <main className="auth-page">
    <section className="auth-panel">
      <div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div>
      <div className="auth-copy"><span className="eyebrow"><Sparkles size={13}/> LEARN TOGETHER. SOLVE SMARTER.</span><h1>{mode === 'sign_in' ? 'Good to have you back.' : 'Your next breakthrough starts here.'}</h1><p>{mode === 'sign_in' ? 'Sign in to pick up where your learning left off.' : 'Join students who help each other understand the hard parts.'}</p></div>
      <div className="auth-form-card">
        {configurationError ? <div className="auth-config-warning"><span><LockKeyhole size={17}/></span><div><b>Connect your Supabase project</b><p>{configurationError}</p><small>Copy <code>.env.example</code> to <code>.env</code>, add your project URL and publishable key, then restart the dev server. Never use a service-role or secret key here.</small></div></div> : <>
          <div className="auth-tabs"><button className={mode === 'sign_in' ? 'selected' : ''} onClick={() => { setMode('sign_in'); setError(''); setMessage('') }}>Sign in</button><button className={mode === 'sign_up' ? 'selected' : ''} onClick={() => { setMode('sign_up'); setError(''); setMessage('') }}>Create account</button></div>
          {message && <div className="auth-notice"><Mail size={16}/><p>{message}</p></div>}
          <form className="auth-form" onSubmit={submit}>
            {mode === 'sign_up' && <>
              <label>Display name<div className="auth-input"><UserRound size={16}/><input required autoComplete="name" maxLength={60} value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="e.g. Gift Okafor"/></div></label>
              <label>Username<div className="auth-input"><span className="username-at">@</span><input required autoComplete="username" minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}" value={username} onChange={e => setUsername(e.target.value)} placeholder="gifto"/></div><small>3–24 letters, numbers, or underscores.</small></label>
            </>}
            <label>Email address<div className="auth-input"><Mail size={16}/><input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/></div></label>
            <label>Password<div className="auth-input"><LockKeyhole size={16}/><input required type="password" autoComplete={mode === 'sign_in' ? 'current-password' : 'new-password'} minLength={8} value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === 'sign_in' ? 'Your password' : 'At least 8 characters'}/></div></label>
            {error && <div className="auth-error" role="alert">{error}</div>}
            <button className="primary-button auth-submit" type="submit" disabled={submitting}>{submitting ? <><LoaderCircle size={16} className="auth-spinner"/> Please wait…</> : <>{mode === 'sign_in' ? 'Sign in to PeerSolve' : 'Create student account'} <ArrowRight size={16}/></>}</button>
          </form>
          <div className="auth-privacy"><ShieldCheck size={14}/> Your email is private and never shown on your profile.</div>
        </>}
      </div>
      <p className="auth-footer">By continuing, you agree to use PeerSolve to learn and help respectfully.</p>
    </section>
    <aside className="auth-aside"><div className="auth-aside-content"><div className="auth-aside-mark"><BookOpen size={22}/></div><span className="auth-aside-kicker">A BETTER WAY THROUGH THE TOUGH ONES</span><h2>Stuck on a question?<br/><em>Get a student-powered explanation.</em></h2><p>Ask classmates who’ve just figured it out. Share the reasoning. Make the next hard question feel easier.</p><div className="auth-aside-perks"><span><Check size={15}/> Step-by-step explanations</span><span><Check size={15}/> Earn XP by helping others</span><span><Check size={15}/> A safer, school-centered community</span></div><div className="auth-aside-quote"><span className="quote-avatars"><i>AO</i><i>TK</i><i>FN</i></span><span>Learn together.<br/><b>Solve smarter.</b></span><Users size={17}/></div></div></aside>
  </main>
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
    <fieldset className="subject-picker"><legend>Subjects you’re interested in <span>Choose at least one</span></legend><div>{subjects.map(subject => <button type="button" key={subject} className={selectedSubjects.includes(subject) ? 'subject-choice chosen' : 'subject-choice'} onClick={() => toggleSubject(subject)}>{selectedSubjects.includes(subject) && <Check size={13}/>} {subject}</button>)}</div></fieldset>
    {error && <div className="auth-error" role="alert">{error}</div>}{signOutError && <div className="auth-error" role="alert">{signOutError}</div>}
    <button className="primary-button auth-submit" disabled={submitting}>{submitting ? <><LoaderCircle size={16} className="auth-spinner"/> Saving your profile…</> : <>Continue to PeerSolve <ArrowRight size={16}/></>}</button>
  </form><div className="onboarding-bottom"><span><LockKeyhole size={13}/> Your email stays private.</span><button type="button" onClick={() => void handleSignOut()}>Sign out</button></div></div></main>
}
