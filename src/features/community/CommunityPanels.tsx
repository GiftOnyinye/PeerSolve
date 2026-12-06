import { useEffect, useRef, useState } from 'react'
import { Activity, Award, Bell, Check, ChevronRight, CircleAlert, LoaderCircle, MapPin, MessageCircle, ShieldCheck, ThumbsUp, Trophy, UserRound } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import type { AppRole, ProfileRow } from '../../lib/database.types'
import { deleteExplanation, getQuestionCatalog } from '../questions/questionService'
import {
  getMyEarnedBadges,
  getMyNotifications,
  getModerationReports,
  getVerifiedSchools,
  getVerifiedSchoolName,
  markNotificationRead,
  reviewModerationReport,
  submitContentReport,
  type EarnedBadge,
  type ModerationReportView,
} from './communityService'

export type DashboardSummary = {
  questionsPosted: number
  questionsSolved: number
  explanationsSubmitted: number
}

export type DashboardActivity = {
  id: string
  title: string
  detail: string
  createdAt: string
  questionId: string | null
}

export function ProfileWorkspace({
  profile,
  summary,
  summaryLoading,
  summaryError,
  onRetrySummary,
  onNotify,
}: {
  profile: ProfileRow
  summary: DashboardSummary | null
  summaryLoading: boolean
  summaryError: string
  onRetrySummary: () => void
  onNotify: (message: string) => void
}) {
  const { saveOnboarding } = useAuth()
  const [school, setSchool] = useState<string | null>(null)
  const [verifiedSchools, setVerifiedSchools] = useState<Awaited<ReturnType<typeof getVerifiedSchools>>>([])
  const [schoolId, setSchoolId] = useState(profile.school_id)
  const [schoolOptionsLoaded, setSchoolOptionsLoaded] = useState(false)
  const [schoolOptionsError, setSchoolOptionsError] = useState('')
  const [schoolError, setSchoolError] = useState('')
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [username, setUsername] = useState(profile.username)
  const [country, setCountry] = useState(profile.country ?? '')
  const [level, setLevel] = useState(profile.academic_level ?? '')
  const [subjects, setSubjects] = useState<string[]>(profile.preferred_subjects)
  const [subjectChoices, setSubjectChoices] = useState<string[]>(profile.preferred_subjects)
  const [subjectChoicesError, setSubjectChoicesError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    getVerifiedSchoolName(profile.school_id).then(value => {
      if (active) setSchool(value)
    }).catch(() => {
      if (active) setSchoolError('School information is temporarily unavailable.')
    })
    return () => { active = false }
  }, [profile.school_id])

  useEffect(() => {
    let active = true
    getVerifiedSchools().then(rows => {
      if (!active) return
      setVerifiedSchools(rows)
      setSchoolId(profile.school_id && rows.some(item => item.id === profile.school_id) ? profile.school_id : null)
      setSchoolOptionsLoaded(true)
    }).catch(() => {
      if (active) {
        setSchoolOptionsError('Verified school options could not be loaded. Your current school selection will be preserved.')
        setSchoolOptionsLoaded(false)
      }
    })
    return () => { active = false }
  }, [profile.school_id])

  useEffect(() => {
    let active = true
    getQuestionCatalog().then(catalog => {
      if (!active) return
      setSubjectChoices([...new Set([...profile.preferred_subjects, ...catalog.subjects.map(item => item.name)])].sort())
    }).catch(() => {
      if (active) setSubjectChoicesError('Some subject choices could not be loaded. Your current choices are preserved.')
    })
    return () => { active = false }
  }, [profile.preferred_subjects])

  function beginEditing() {
    setDisplayName(profile.display_name)
    setUsername(profile.username)
    setCountry(profile.country ?? '')
    setLevel(profile.academic_level ?? '')
    setSubjects(profile.preferred_subjects)
    setSchoolId(!schoolOptionsLoaded ? profile.school_id : profile.school_id && verifiedSchools.some(item => item.id === profile.school_id) ? profile.school_id : null)
    setFormError('')
    setEditing(true)
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    if (!subjects.length) {
      setFormError('Choose at least one subject.')
      return
    }
    setSaving(true)
    try {
      await saveOnboarding({
        username,
        display_name: displayName,
        country,
        academic_level: level,
        preferred_subjects: subjects,
        school_id: schoolId,
      })
      setEditing(false)
      onNotify('Your profile was updated.')
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Your profile could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  function toggleSubject(subject: string) {
    setSubjects(current => current.includes(subject) ? current.filter(item => item !== subject) : [...current, subject])
  }

  const initials = profile.display_name.trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const metric = (value: number | undefined) => summaryLoading ? '…' : summaryError ? '—' : String(value ?? 0)

  return <section className="community-page profile-workspace">
    <div className="community-page-heading"><div><span className="eyebrow"><UserRound size={14}/> YOUR PROFILE</span><h1>Your learning profile</h1><p>Manage the profile details shown in your learning space.</p></div>
      {profile.role === 'student' && !editing && <button className="primary-button" type="button" onClick={beginEditing}>Edit profile</button>}
    </div>
    <div className="profile-overview-card">
      <span className="profile-avatar-large">{initials || 'S'}</span>
      <div className="profile-overview-copy"><h2>{profile.display_name}</h2><p>@{profile.username}</p><span className="profile-role-chip"><ShieldCheck size={13}/>{profile.role === 'moderator' ? 'Community moderator' : 'Student'}</span></div>
      {!editing && <div className="profile-overview-location"><MapPin size={15}/><span>{profile.country || 'Location not added'}<small>{schoolError || school || (profile.school_id ? 'Loading school…' : 'No school selected')}</small></span></div>}
    </div>

    {editing ? <form className="profile-edit-card" onSubmit={event => void save(event)}>
      <div className="profile-edit-heading"><div><h2>Edit profile</h2><p>Your email, role and XP are not editable here.</p></div><button type="button" className="auth-secondary" onClick={() => setEditing(false)}>Cancel</button></div>
      <div className="profile-edit-grid">
        <label>Display name<input required maxLength={60} value={displayName} onChange={event => setDisplayName(event.target.value)}/></label>
        <label>Username<input required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}" value={username} onChange={event => setUsername(event.target.value)}/><small>3–24 letters, numbers or underscores.</small></label>
        <label>Country<input required maxLength={80} value={country} onChange={event => setCountry(event.target.value)}/></label>
        <label>Academic level<select required value={level} onChange={event => setLevel(event.target.value)}><option value="">Choose your level</option><option>Junior secondary</option><option>Senior secondary</option><option>Year 7</option><option>Year 8</option><option>Year 9</option><option>Year 10</option><option>Year 11</option><option>Year 12</option><option>University</option><option>Other</option></select></label>
        <label>Verified school<select disabled={!schoolOptionsLoaded} value={schoolId ?? ''} onChange={event => setSchoolId(event.target.value || null)}><option value="">No school selected</option>{verifiedSchools.map(item => <option key={item.id} value={item.id}>{item.name} · {item.country}</option>)}</select><small>{schoolOptionsError || 'Only schools verified by PeerSolve can be selected.'}</small></label>
      </div>
      <fieldset className="profile-subject-picker"><legend>Subjects you’re interested in</legend><div>{subjectChoices.map(subject => <button type="button" key={subject} aria-pressed={subjects.includes(subject)} className={subjects.includes(subject) ? 'subject-choice chosen' : 'subject-choice'} onClick={() => toggleSubject(subject)}>{subjects.includes(subject) && <Check size={13}/>} {subject}</button>)}</div></fieldset>
      {subjectChoicesError && <p className="profile-inline-error" role="status">{subjectChoicesError}</p>}
      {school && <p className="profile-readonly-school"><MapPin size={14}/> Verified school: {school}</p>}
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <button className="primary-button" type="submit" disabled={saving}>{saving ? <><LoaderCircle size={15} className="auth-spinner"/> Saving…</> : 'Save profile'}</button>
    </form> : <div className="profile-columns">
      <article className="profile-panel"><h2>About you</h2><p>{profile.academic_level || 'Academic level not added'}</p><div className="profile-info"><span><MapPin size={15}/>{profile.country || 'Location not added'}</span><span><Award size={15}/>{profile.preferred_subjects.length ? profile.preferred_subjects.join(', ') : 'No subjects selected'}</span></div>{schoolError && <p className="profile-inline-error" role="status">{schoolError}</p>}</article>
      <article className="profile-panel"><h2>Your contributions</h2>{summaryError ? <div className="inline-load-error" role="alert"><p>{summaryError}</p><button className="text-button" type="button" onClick={onRetrySummary}>Retry</button></div> : <div className="impact-grid"><span><b>{metric(summary?.questionsPosted)}</b><small>Questions posted</small></span><span><b>{metric(summary?.questionsSolved)}</b><small>Questions solved</small></span><span><b>{metric(summary?.explanationsSubmitted)}</b><small>Explanations</small></span></div>}</article>
    </div>}
    <article className="profile-panel profile-xp-note"><h2>Contribution points</h2><p>{profile.xp.toLocaleString()} stored XP</p><small>XP awards are not active yet; no new points are being added by this workflow.</small></article>
  </section>
}

export function LeaderboardUnavailable() {
  return <section className="community-page unavailable-panel"><span className="eyebrow"><Trophy size={14}/> COMMUNITY SPOTLIGHT</span><h1>Leaderboard</h1><div className="community-empty"><Trophy size={24}/><h2>Rankings are not available yet</h2><p>PeerSolve has not enabled server-controlled XP awards, so it does not show student rankings or sample scores.</p></div></section>
}

export function AchievementsWorkspace({ userId }: { userId: string }) {
  const [badges, setBadges] = useState<EarnedBadge[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    getMyEarnedBadges(userId).then(rows => { if (active) setBadges(rows) })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Achievements could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [userId, retry])

  return <section className="community-page"><div className="community-page-heading"><div><span className="eyebrow"><Award size={14}/> YOUR MILESTONES</span><h1>Achievements</h1><p>Only badges recorded for your profile appear here.</p></div></div>
    {loading ? <div className="community-empty"><LoaderCircle className="auth-spinner" size={22}/><p>Loading your badges…</p></div>
      : error ? <div className="community-empty" role="alert"><CircleAlert size={22}/><p>{error}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></div>
      : !badges.length ? <div className="community-empty"><Award size={24}/><h2>No badges recorded yet</h2><p>Badge awards are not active in this version. This page will show a badge when one is recorded for your account.</p></div>
      : <div className="badge-grid">{badges.map(item => <article className="badge-card earned" key={item.badge.id}><span className="badge-emoji" aria-hidden="true">{item.badge.icon}</span><span className="badge-check"><Check size={13}/></span><h3>{item.badge.name}</h3><p>{item.badge.description}</p><small>RECORDED {new Date(item.earnedAt).toLocaleDateString()}</small></article>)}</div>}
  </section>
}

export function NotificationCenter({
  userId,
  refreshKey,
  onOpenQuestion,
  onNotify,
}: {
  userId: string
  refreshKey: number
  onOpenQuestion: (questionId: string) => void
  onNotify: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<Awaited<ReturnType<typeof getMyNotifications>>>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [retry, setRetry] = useState(0)
  const unread = notifications.filter(item => !item.is_read).length

  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    getMyNotifications(userId).then(rows => { if (active) setNotifications(rows) })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Notifications could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [userId, refreshKey, retry])

  async function markRead(id: string) {
    setBusyId(id)
    try {
      await markNotificationRead(id, userId)
      setNotifications(current => current.map(item => item.id === id ? { ...item, is_read: true } : item))
    } catch (caught) {
      onNotify(caught instanceof Error ? caught.message : 'That notification could not be updated.')
    } finally { setBusyId('') }
  }

  return <div className="notification-center">
    <button className="icon-button notification-btn" onClick={() => setOpen(value => !value)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} aria-controls="notification-panel"><Bell size={19}/>{unread > 0 && <i aria-hidden="true"/>}</button>
    {open && <section className="notification-pop" id="notification-panel" aria-label="Notifications">
      <div className="pop-head"><b>Notifications</b><span>{unread ? `${unread} unread` : 'Up to date'}</span></div>
      {loading ? <div className="notification-empty"><LoaderCircle size={18} className="auth-spinner"/> Loading…</div>
        : error ? <div className="notification-empty" role="alert"><p>{error}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
        : !notifications.length ? <div className="notification-empty"><Bell size={18}/><p>No notifications yet.</p></div>
        : <div className="notification-list">{notifications.map(item => <article className={`notification-row ${item.is_read ? 'read' : 'unread'}`} key={item.id}>
          <button className="notification-open" type="button" onClick={() => { if (item.related_question_id) { setOpen(false); onOpenQuestion(item.related_question_id) } }} disabled={!item.related_question_id}>
            <span className="notice-icon violet">{item.type === 'explanation_helpful' ? <ThumbsUp size={15}/> : <MessageCircle size={15}/>}</span><span><b>{item.message}</b><small>{new Date(item.created_at).toLocaleString()}</small></span>
          </button>
          {!item.is_read && <button className="notification-mark-read" type="button" disabled={busyId === item.id} onClick={() => void markRead(item.id)}>{busyId === item.id ? 'Saving…' : 'Mark read'}</button>}
        </article>)}</div>}
      <button className="view-all" type="button" onClick={() => setOpen(false)}>Close</button>
    </section>}
  </div>
}

export function ReportContentButton({ contentType, contentId }: { contentType: 'question' | 'explanation'; contentId: string }) {
  const [open, setOpen] = useState(false)
  return <><button className="report-content-button" type="button" onClick={() => setOpen(true)}><CircleAlert size={14}/> Report</button>{open && <ReportDialog contentType={contentType} contentId={contentId} onClose={() => setOpen(false)}/>}</>
}

function ReportDialog({ contentType, contentId, onClose }: { contentType: 'question' | 'explanation'; contentId: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [category, setCategory] = useState<'spam' | 'harassment' | 'inappropriate' | 'misleading' | 'other'>('inappropriate')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setSubmitting(true)
    try {
      const created = await submitContentReport({ contentType, contentId, category, reason })
      setError(created ? 'Your report was sent to the moderation team.' : 'You have already reported this content.')
      if (created) window.setTimeout(onClose, 900)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your report could not be sent.')
    } finally { setSubmitting(false) }
  }

  return <dialog ref={dialogRef} className="report-dialog" aria-labelledby="report-heading" onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === dialogRef.current) onClose() }}>
    <form className="report-form" onSubmit={event => void submit(event)}>
      <div className="report-dialog-heading"><span className="auth-state-icon"><ShieldCheck size={18}/></span><div><h2 id="report-heading">Report this {contentType}</h2><p>Reports are only visible to you and authorized moderators.</p></div></div>
      <label>Reason<select value={category} onChange={event => setCategory(event.target.value as typeof category)}><option value="spam">Spam</option><option value="harassment">Harassment</option><option value="inappropriate">Inappropriate content</option><option value="misleading">Misleading explanation</option><option value="other">Other</option></select></label>
      <label>What should a moderator know?<textarea required minLength={5} maxLength={900} rows={4} value={reason} onChange={event => setReason(event.target.value)} placeholder="Describe the concern without sharing private information."/></label>
      {error && <p className={error.startsWith('Your report was sent') || error.startsWith('You have already') ? 'auth-notice' : 'auth-error'} role="status">{error}</p>}
      <div className="report-dialog-actions"><button className="auth-secondary" type="button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Sending…' : 'Send report'}</button></div>
    </form>
  </dialog>
}

export function ModerationWorkspace({
  currentRole,
  onNotify,
}: {
  currentRole: AppRole
  onNotify: (message: string) => void
}) {
  const [reports, setReports] = useState<ModerationReportView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [retry, setRetry] = useState(0)
  const canModerate = currentRole === 'moderator' || currentRole === 'admin'

  async function reload() {
    setLoading(true); setError('')
    try { setReports(await getModerationReports()) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Reports could not be loaded.') }
    finally { setLoading(false) }
  }
  useEffect(() => { if (canModerate) void reload() }, [canModerate, retry])

  async function updateStatus(report: ModerationReportView, status: 'reviewing' | 'resolved' | 'dismissed') {
    setBusyId(report.row.id)
    try { await reviewModerationReport(report.row.id, status); await reload(); onNotify('Report status updated.') }
    catch (caught) { onNotify(caught instanceof Error ? caught.message : 'The report could not be updated.') }
    finally { setBusyId('') }
  }

  async function removeExplanation(report: ModerationReportView) {
    const id = report.content.explanationId
    if (!id || !window.confirm('Remove this explanation? This cannot be undone.')) return
    setBusyId(report.row.id)
    try { await deleteExplanation(id); await reload(); onNotify('Explanation removed. The report remains available for review.') }
    catch (caught) { onNotify(caught instanceof Error ? caught.message : 'The explanation could not be removed.') }
    finally { setBusyId('') }
  }

  if (!canModerate) return <section className="community-page"><div className="community-empty"><ShieldCheck size={24}/><h2>Moderator access required</h2><p>This moderation area is restricted to authorized moderators.</p></div></section>
  return <section className="community-page moderation-workspace"><div className="community-page-heading"><div><span className="eyebrow"><ShieldCheck size={14}/> COMMUNITY CARE</span><h1>Moderation reports</h1><p>Report details are private to the reporter and authorized moderators. Reporter identities are not shown here.</p></div><button className="auth-secondary" type="button" onClick={() => setRetry(value => value + 1)}>Refresh reports</button></div>
    {loading ? <div className="community-empty"><LoaderCircle size={22} className="auth-spinner"/><p>Loading reports…</p></div>
      : error ? <div className="community-empty" role="alert"><p>{error}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></div>
      : !reports.length ? <div className="community-empty"><ShieldCheck size={24}/><h2>No open reports</h2><p>New reports will appear here for authorized moderators.</p></div>
      : <div className="moderation-report-list">{reports.map(report => <article className="moderation-report-card" key={report.row.id}>
        <div className="moderation-report-header"><span className="status-chip">{report.row.status}</span><span>{new Date(report.row.created_at).toLocaleString()}</span></div>
        <div className="moderation-report-content"><small>{report.row.reported_content_type}</small><h2>{report.content.title}</h2>{report.content.detail && <p>{report.content.detail}</p>}</div>
        <div className="moderation-report-reason"><b>Report reason</b><p>{report.row.reason}</p></div>
        {report.content.questionId && <button className="text-button" type="button" onClick={() => window.open(`/questions/${report.content.questionId}`, '_blank', 'noopener,noreferrer')}>Open related question <ChevronRight size={14}/></button>}
        <div className="moderation-report-actions"><button type="button" className="auth-secondary" disabled={busyId === report.row.id} onClick={() => void updateStatus(report, 'reviewing')}>Mark reviewing</button>
          {report.content.explanationId && <button type="button" className="delete-explanation" disabled={busyId === report.row.id} onClick={() => void removeExplanation(report)}>Remove explanation</button>}
          <button type="button" className="primary-button" disabled={busyId === report.row.id} onClick={() => void updateStatus(report, 'resolved')}>Resolve</button>
          <button type="button" className="auth-secondary" disabled={busyId === report.row.id} onClick={() => void updateStatus(report, 'dismissed')}>Dismiss</button>
        </div>
      </article>)}</div>}
  </section>
}

export function RecentActivity({ items, loading, error, onRetry, onOpenQuestion }: {
  items: DashboardActivity[]
  loading: boolean
  error: string
  onRetry: () => void
  onOpenQuestion: (questionId: string) => void
}) {
  return <div className="activity-card"><div className="rail-heading"><h3><Activity size={16}/> Recent activity</h3></div>
    {loading ? <div className="activity-empty"><LoaderCircle size={16} className="auth-spinner"/> Loading your activity…</div>
      : error ? <div className="activity-empty" role="alert"><p>{error}</p><button className="text-button" onClick={onRetry}>Retry</button></div>
      : !items.length ? <div className="activity-empty"><p>Your questions and contributions will appear here.</p></div>
      : <div className="recent-activity-list">{items.map(item => <div className="recent-activity-item" key={item.id}><span className="activity-icon lilac"><MessageCircle size={14}/></span><span><b>{item.title}</b><small>{item.detail}</small><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString()}</time></span>{item.questionId && <button className="icon-quiet" type="button" aria-label={`Open ${item.detail}`} onClick={() => onOpenQuestion(item.questionId!)}><ChevronRight size={15}/></button>}</div>)}</div>}
  </div>
}
