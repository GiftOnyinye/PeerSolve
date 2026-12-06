import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, CircleHelp, FlaskConical, GraduationCap, Home, Lightbulb, LogOut, Menu, MessageCircle, Plus, Search, ShieldCheck, Sparkles, Trophy, Users, Zap } from 'lucide-react'
import { useAuth } from './auth/AuthProvider'
import { AchievementsWorkspace, LeaderboardUnavailable, ModerationWorkspace, NotificationCenter, ProfileWorkspace, RecentActivity } from './features/community/CommunityPanels'
import { getRecentActivity, type ActivityItem } from './features/community/communityService'
import { AskQuestionModal, QuestionsWorkspace } from './features/questions/QuestionsWorkspace'
import { getDashboardSummary, type DashboardSummary } from './features/questions/questionService'
import { getQuestionIdFromPath, getQuestionReturnPath, getSectionForPath, isKnownAppPath, pathForSection, type AppSection } from './lib/navigation'

const baseTabs: { label: AppSection; icon: typeof Home }[] = [
  { label: 'Home', icon: Home },
  { label: 'Explore questions', icon: Search },
  { label: 'My questions', icon: BookOpen },
  { label: 'Answer questions', icon: MessageCircle },
  { label: 'Leaderboard', icon: Trophy },
  { label: 'Achievements', icon: Lightbulb },
  { label: 'My profile', icon: Users },
]

function App() {
  const { profile, user, signOut } = useAuth()
  const [location, setLocation] = useState(() => ({ pathname: window.location.pathname, search: window.location.search }))
  const [showAsk, setShowAsk] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState('')
  const [summaryRetry, setSummaryRetry] = useState(0)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [activityLoading, setActivityLoading] = useState(false)
  const [activityError, setActivityError] = useState('')
  const [activityRetry, setActivityRetry] = useState(0)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [toast, setToast] = useState('')

  const active = useMemo(() => getSectionForPath(location.pathname), [location.pathname])
  const selectedQuestionId = useMemo(() => getQuestionIdFromPath(location.pathname), [location.pathname])
  const tabs = useMemo(() => profile?.role === 'moderator'
    ? [...baseTabs.filter(tab => tab.label !== 'Leaderboard' && tab.label !== 'Achievements'), { label: 'Moderation' as const, icon: ShieldCheck }]
    : baseTabs, [profile?.role])
  const workspaceMode = active === 'My questions' ? 'mine' : active === 'Answer questions' ? 'help' : 'all'

  const notify = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2600)
  }, [])

  const navigatePath = useCallback((path: string, replace = false) => {
    if (replace) window.history.replaceState({}, document.title, path)
    else if (`${window.location.pathname}${window.location.search}` !== path) window.history.pushState({}, document.title, path)
    setLocation({ pathname: window.location.pathname, search: window.location.search })
  }, [])

  const navigateSection = useCallback((section: AppSection) => navigatePath(pathForSection(section)), [navigatePath])
  const navigateQuestion = useCallback((questionId: string | null) => {
    if (questionId) {
      const from = selectedQuestionId ? getQuestionReturnPath(location.search) : pathForSection(active)
      navigatePath(`/questions/${encodeURIComponent(questionId)}?from=${encodeURIComponent(from)}`)
      return
    }
    navigatePath(getQuestionReturnPath(location.search))
  }, [active, location.search, navigatePath, selectedQuestionId])

  useEffect(() => {
    const onPopState = () => setLocation({ pathname: window.location.pathname, search: window.location.search })
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (!isKnownAppPath(location.pathname)) navigatePath('/', true)
  }, [location.pathname, navigatePath])

  useEffect(() => {
    if (!user) return
    let current = true
    setSummaryLoading(true)
    setSummaryError('')
    getDashboardSummary(user.id).then(value => { if (current) setSummary(value) })
      .catch(caught => { if (current) setSummaryError(caught instanceof Error ? caught.message : 'Your contribution summary could not be loaded.') })
      .finally(() => { if (current) setSummaryLoading(false) })
    return () => { current = false }
  }, [user?.id, refreshKey, summaryRetry])

  useEffect(() => {
    if (!user) return
    let current = true
    setActivityLoading(true)
    setActivityError('')
    getRecentActivity(user.id).then(rows => { if (current) setActivity(rows) })
      .catch(caught => { if (current) setActivityError(caught instanceof Error ? caught.message : 'Your recent activity could not be loaded.') })
      .finally(() => { if (current) setActivityLoading(false) })
    return () => { current = false }
  }, [user?.id, refreshKey, activityRetry])

  const handleQuestionCreated = () => {
    setShowAsk(false)
    setRefreshKey(value => value + 1)
    navigateSection('My questions')
    notify('Your question is live on the bounty board')
  }

  const initials = (profile?.display_name || 'S').trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const studentCanAsk = profile?.role === 'student'

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><span className="brand-p">P</span><span className="brand-s">S</span></div><span>peer<span className="brand-accent">solve</span></span></div>
      <div className="school-switch"><span className="school-emblem"><GraduationCap size={16}/></span><span className="school-copy"><b>Your learning space</b><small>Questions and explanations</small></span><ChevronDown size={15} className="muted"/></div>
      <div className="nav-caption">YOUR SPACE</div>
      <nav className="side-nav" aria-label="Main navigation">{tabs.map(({ label, icon: Icon }) => <button key={label} type="button" className={`nav-item ${active === label ? 'active' : ''}`} aria-current={active === label ? 'page' : undefined} onClick={() => { navigateSection(label); setMobileMenu(false) }}><Icon size={18}/><span>{label}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="streak-card"><div className="streak-top"><span className="streak-icon"><Sparkles size={17}/></span><b>Learning together</b></div><p>Ask a question or share<br/><strong>a thoughtful explanation.</strong></p><div className="streak-days" aria-hidden="true"><span>Q</span><span>A</span><span>Q</span><span>A</span><span>Q</span><span>A</span><span>Q</span></div></div><div className="profile-mini"><div className="avatar avatar-me">{initials}</div><span><b>{profile?.display_name || 'Student'}</b><small>{profile?.academic_level || (profile?.role === 'moderator' ? 'Community moderator' : 'PeerSolve student')}</small></span></div></div>
    </aside>

    <main className="main-area">
      <header className="topbar"><button type="button" className="icon-button mobile-menu-button" onClick={() => setMobileMenu(value => !value)} aria-label={mobileMenu ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileMenu}><Menu size={20}/></button><div className="breadcrumbs">My space <span>/</span> <b>{active}</b></div><div className="top-actions"><span className="today-date">PeerSolve student space</span>{user && <NotificationCenter userId={user.id} refreshKey={refreshKey} onOpenQuestion={id => navigateQuestion(id)} onNotify={notify}/>}<button className="top-avatar" aria-label={`Signed in as ${profile?.display_name || 'student'}`}>{initials}</button><button type="button" className="icon-button signout-button" onClick={() => { void signOut().catch(() => notify('Could not sign out. Please try again.')) }} aria-label="Sign out"><LogOut size={17}/></button></div></header>
      <div className="page-content">
        {active === 'Leaderboard' ? <LeaderboardUnavailable/>
          : active === 'Achievements' && user ? <AchievementsWorkspace userId={user.id}/>
          : active === 'My profile' && profile ? <ProfileWorkspace profile={profile} summary={summary} summaryLoading={summaryLoading} summaryError={summaryError} onRetrySummary={() => setSummaryRetry(value => value + 1)} onNotify={notify}/>
          : active === 'Moderation' ? <ModerationWorkspace currentRole={profile?.role ?? 'student'} onNotify={notify}/>
          : active === 'Home' ? <>
            <section className="welcome-row"><div><div className="eyebrow"><Sparkles size={13}/> {profile?.role === 'moderator' ? 'COMMUNITY MODERATION' : 'YOUR LEARNING SPACE'}</div><h1>{profile?.role === 'moderator' ? 'Welcome, moderator' : `Welcome, ${profile?.display_name.split(' ')[0] || 'Student'}`} <span className="wave">✦</span></h1><p>{profile?.role === 'moderator' ? 'Review reports and help keep the learning space safe.' : 'Your next breakthrough might be one question away.'}</p></div>{studentCanAsk && <button className="primary-button" onClick={() => setShowAsk(true)}><Plus size={18}/> Post a question</button>}</section>
              <section className="stats-row" aria-label="Your contribution summary"><Stat icon={<Zap size={18}/>} value={profile?.xp.toLocaleString() ?? '—'} label="Stored XP" tone="gold" foot="No new XP awards are active" loading={false}/><Stat icon={<CircleHelp size={18}/>} value={summaryLoading ? '…' : summaryError ? '—' : String(summary?.questionsPosted ?? 0)} label="Questions posted" tone="purple" foot="Your questions" loading={summaryLoading}/><Stat icon={<CheckCircle2 size={18}/>} value={summaryLoading ? '…' : summaryError ? '—' : String(summary?.questionsSolved ?? 0)} label="Questions solved" tone="green" foot="Accepted answers" loading={summaryLoading}/><Stat icon={<Lightbulb size={18}/>} value={summaryLoading ? '…' : summaryError ? '—' : String(summary?.explanationsSubmitted ?? 0)} label="Explanations" tone="blue" foot="Step-by-step responses" loading={summaryLoading}/></section>
            {summaryError && <div className="dashboard-error" role="alert"><span>{summaryError}</span><button type="button" className="text-button" onClick={() => setSummaryRetry(value => value + 1)}>Retry</button></div>}
            <div className="dashboard-grid"><div className="dashboard-main"><section className="quick-section"><div className="section-heading"><div><h2>{profile?.role === 'moderator' ? 'Moderation tools' : 'Make a little progress'}</h2><p>{profile?.role === 'moderator' ? 'Review reports from the community.' : 'Small steps add up to big breakthroughs.'}</p></div></div><div className="quick-actions">{studentCanAsk && <button className="quick-card ask-card" onClick={() => setShowAsk(true)}><span className="quick-icon violet-bg"><Plus size={19}/></span><span><b>Ask a question</b><small>Get unstuck, together</small></span><ArrowRight size={17}/></button>}<button className="quick-card help-card" onClick={() => navigateSection('Answer questions')}><span className="quick-icon mint-bg"><Lightbulb size={19}/></span><span><b>{profile?.role === 'moderator' ? 'Review content' : 'Help someone'}</b><small>{profile?.role === 'moderator' ? 'Open moderation reports' : 'Share what you know'}</small></span><ArrowRight size={17}/></button><button className="quick-card topic-card" onClick={() => navigateSection('Explore questions')}><span className="quick-icon peach-bg"><FlaskConical size={19}/></span><span><b>Explore questions</b><small>Find community content</small></span><ArrowRight size={17}/></button></div></section>
              <QuestionsWorkspace mode="all" currentUserId={user?.id ?? ''} currentRole={profile?.role ?? 'student'} refreshKey={refreshKey} embedded selectedQuestionId={selectedQuestionId} onNavigateQuestion={navigateQuestion} onAsk={() => setShowAsk(true)} onNotify={notify}/>
            </div><aside className="right-rail"><div className="level-card"><div className="level-top"><div><span className="tiny-label">YOUR CONTRIBUTION</span><h3>{profile?.display_name.split(' ')[0] || 'Student'}</h3></div><span className="level-badge"><Zap size={14} fill="currentColor"/> {profile?.xp.toLocaleString() ?? 0} XP</span></div><p>Your stored XP is shown from your profile.<br/><b>New XP awards are not active.</b></p><div className="level-divider"/><div className="level-foot"><span className="avatar-stack"><i className="stack-a">Q</i><i className="stack-b">A</i><i className="stack-c">S</i></span><span>in your community<br/><b>learning together</b></span><ArrowRight size={15}/></div></div>
              <RecentActivity items={activity} loading={activityLoading} error={activityError} onRetry={() => setActivityRetry(value => value + 1)} onOpenQuestion={id => navigateQuestion(id)}/>
              <div className="community-card"><div className="community-icon"><Users size={17}/></div><div><b>Better, together.</b><p>Every explanation makes<br/>our community stronger.</p><button onClick={() => navigateSection('Explore questions')}>Explore questions <ArrowRight size={13}/></button></div></div>
            </aside></div>
          </> : <QuestionsWorkspace mode={workspaceMode} currentUserId={user?.id ?? ''} currentRole={profile?.role ?? 'student'} refreshKey={refreshKey} selectedQuestionId={selectedQuestionId} onNavigateQuestion={navigateQuestion} onAsk={() => setShowAsk(true)} onNotify={notify}/>}
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">{tabs.slice(0, 5).map(({ label, icon: Icon }) => <button type="button" className={active === label ? 'selected' : ''} aria-current={active === label ? 'page' : undefined} key={label} onClick={() => navigateSection(label)}><Icon size={19}/><span>{label.split(' ')[0]}</span></button>)}</nav>
    </main>
    {studentCanAsk && user && <AskQuestionModal open={showAsk} userId={user.id} profile={profile} onClose={() => setShowAsk(false)} onCreated={handleQuestionCreated}/>}
    {toast && <div className="toast" role="status"><Check size={17}/>{toast}</div>}
  </div>
}

function Stat({ icon, value, label, tone, foot, loading }: { icon: React.ReactNode; value: string; label: string; tone: string; foot: string; loading: boolean }) {
  return <div className="stat-card" aria-busy={loading}><span className={`stat-icon ${tone}`}>{icon}</span><div className="stat-copy"><b>{value}</b><span>{label}</span><small>{foot}</small></div></div>
}

export default App
