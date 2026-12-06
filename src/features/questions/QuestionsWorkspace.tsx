import { useEffect, useRef, useState } from 'react'
import { ArrowDownUp, ArrowRight, CheckCircle2, Clock3, Lightbulb, LoaderCircle, MessageCircle, Plus, Send, ShieldCheck, ThumbsUp, Trash2, Users, Zap } from 'lucide-react'
import type { AppRole, Difficulty, ExplanationStepRow, ProfileRow, SubjectRow, TopicRow } from '../../lib/database.types'
import { ReportContentButton } from '../community/CommunityPanels'
import { acceptExplanation, createQuestion, deleteExplanation, editExplanation, getQuestionCatalog, getQuestionDetail, listQuestions, submitExplanation, toggleHelpfulVote, updateQuestion, type ExplanationStepDraft, type QuestionCardData, type QuestionDetailData, type QuestionDraft } from './questionService'

type Mode = 'all' | 'mine' | 'help'

type QuestionsWorkspaceProps = {
  mode: Mode
  currentUserId: string
  currentRole: AppRole
  refreshKey: number
  embedded?: boolean
  selectedQuestionId?: string | null
  onNavigateQuestion: (questionId: string | null) => void
  onAsk: () => void
  onNotify: (message: string) => void
}

export function QuestionsWorkspace({ mode, currentUserId, currentRole, refreshKey, embedded = false, selectedQuestionId = null, onNavigateQuestion, onAsk, onNotify }: QuestionsWorkspaceProps) {
  const [questions, setQuestions] = useState<QuestionCardData[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [moreError, setMoreError] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [catalog, setCatalog] = useState<{ subjects: SubjectRow[]; topics: TopicRow[] }>({ subjects: [], topics: [] })
  const [subjectId, setSubjectId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [sort, setSort] = useState('Newest')

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let active = true
    setLoading(true)
    setHasMore(false)
    setMoreError('')
    setError('')
    const filters = {
      mode,
      userId: currentUserId,
      subjectId: subjectId || null,
      topicId: topicId || null,
      difficulty: difficulty || null,
      unanswered: sort === 'Unanswered',
      search: debouncedQuery,
      sort: sort === 'Highest XP' ? 'highest_xp' as const : sort === 'Easiest first' ? 'easiest' as const : 'newest' as const,
    }
    Promise.all([listQuestions(0, 100, filters), getQuestionCatalog()]).then(([rows, loadedCatalog]) => {
      if (!active) return
      setQuestions(rows)
      setHasMore(rows.length === 100)
      setCatalog(loadedCatalog)
    }).catch(caught => {
      if (!active) return
      setError(caught instanceof Error ? caught.message : 'Questions could not be loaded. Try again.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [refreshKey, retry, mode, currentUserId, subjectId, topicId, difficulty, debouncedQuery, sort])

  async function loadMoreQuestions() {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    setMoreError('')
    try {
      const rows = await listQuestions(questions.length, 100, {
        mode,
        userId: currentUserId,
        subjectId: subjectId || null,
        topicId: topicId || null,
        difficulty: difficulty || null,
        unanswered: sort === 'Unanswered',
        search: debouncedQuery,
        sort: sort === 'Highest XP' ? 'highest_xp' : sort === 'Easiest first' ? 'easiest' : 'newest',
      })
      setQuestions(current => [...current, ...rows])
      setHasMore(rows.length === 100)
    } catch (caught) {
      setMoreError(caught instanceof Error ? caught.message : 'More questions could not be loaded.')
    } finally {
      setLoadingMore(false)
    }
  }

  const filtered = questions

  const content = selectedQuestionId
    ? <QuestionDetails
        questionId={selectedQuestionId}
        currentUserId={currentUserId}
        currentRole={currentRole}
        onBack={() => onNavigateQuestion(null)}
        onNotify={onNotify}
        onChanged={() => setRetry(value => value + 1)}
      />
    : <>
        <div className="section-heading board-heading">
          <div>
            <div className="heading-with-pill"><h2>{mode === 'mine' ? 'Your questions' : mode === 'help' ? 'Questions to help with' : embedded ? 'The question board' : 'Explore questions'}</h2><span className="live-pill"><i/> LIVE</span></div>
            <p>Real questions. Clear steps. Better understanding.</p>
          </div>
          {currentRole === 'student' && <button className="text-button" onClick={onAsk}><Plus size={15}/> Post a question</button>}
        </div>
        <div className="board-tools">
          <div className="search-box"><input aria-label="Search question text" placeholder="Search question titles and descriptions…" value={query} onChange={event => setQuery(event.target.value)}/></div>
          <div className="sort-select"><ArrowDownUp size={15}/><select value={sort} onChange={event => setSort(event.target.value)} aria-label="Sort questions"><option>Newest</option><option>Highest XP</option><option>Easiest first</option><option>Unanswered</option></select></div>
        </div>
        <div className="question-filter-row">
          <label>Subject<select value={subjectId} onChange={event => { setSubjectId(event.target.value); setTopicId('') }} aria-label="Filter by subject"><option value="">All subjects</option>{catalog.subjects.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label>Topic<select value={topicId} onChange={event => setTopicId(event.target.value)} aria-label="Filter by topic" disabled={!subjectId}><option value="">All topics</option>{catalog.topics.filter(topic => topic.subject_id === subjectId).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label>Difficulty<select value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty | '')} aria-label="Filter by difficulty"><option value="">Any difficulty</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label>
          {(subjectId || topicId || difficulty || query) && <button className="text-button clear-question-filters" type="button" onClick={() => { setSubjectId(''); setTopicId(''); setDifficulty(''); setQuery(''); setSort('Newest') }}>Clear filters</button>}
        </div>
        {loading ? <div className="empty-state"><LoaderCircle className="auth-spinner" size={22}/><b>Loading questions…</b><p>Checking the student question board.</p></div>
          : error ? <div className="empty-state"><b>Questions could not be loaded</b><p>{error}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>Try again <ArrowRight size={14}/></button></div>
          : <div className="question-list">
              {filtered.slice(0, embedded ? 4 : filtered.length).map(question => <QuestionCard key={question.row.id} question={question} currentUserId={currentUserId} onClick={() => onNavigateQuestion(question.row.id)}/>)}
              {!filtered.length && <div className="empty-state"><b>{mode === 'mine' ? 'You have not posted a question yet' : 'No questions found'}</b><p>{mode === 'mine' ? 'Post a question and it will appear here.' : 'Try a different subject or search term.'}</p>{mode === 'mine' && currentRole === 'student' && <button className="text-button" onClick={onAsk}>Post a question <ArrowRight size={14}/></button>}</div>}
              {!embedded && hasMore && <div className="load-more-wrap">{moreError && <p className="form-error" role="alert">{moreError}</p>}<button className="load-more" disabled={loadingMore} onClick={() => void loadMoreQuestions()}>{loadingMore ? 'Loading questions…' : 'Load more questions'} <ArrowRight size={15}/></button></div>}
            </div>}
      </>

  return embedded ? <section className="board-section">{content}</section> : <section className="board-section question-workspace-page">{content}</section>
}

function QuestionCard({ question, currentUserId, onClick }: { question: QuestionCardData; currentUserId: string; onClick: () => void }) {
  const { row } = question
  const authorName = question.author?.display_name ?? 'PeerSolve student'
  const initials = authorName.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - new Date(row.created_at).getTime()) / 60000))
  const statusLabel = row.status === 'solved' ? 'Solved' : row.status === 'closed' ? 'Closed' : row.status === 'answered' ? 'Answered' : row.author_id === currentUserId ? 'Waiting' : 'Needs help'
  return <button className="question-card" onClick={onClick}>
    <div className="question-top"><div className="question-tags"><span className={`subject-dot ${question.subjectName.toLowerCase().replace(/ /g, '-')}`}/><span className="subject-name">{question.subjectName}</span><span className="tag-sep">·</span><span>{question.topicName}</span><span className={`difficulty ${row.difficulty}`}>{row.difficulty}</span></div><span className="reward"><Zap size={13} fill="currentColor"/>{row.xp_reward} XP bounty</span></div>
    <h3>{row.title}</h3><p className="question-excerpt">{row.description}</p>
    <div className="question-meta"><div className="author-line"><span className="avatar avatar-blue">{initials}</span><span><b>{authorName}</b><small>{question.author?.username ? `@${question.author.username}` : 'Student'}</small></span></div><div className="question-foot"><span><Clock3 size={13}/>{elapsedMinutes < 60 ? `${elapsedMinutes}m ago` : `${Math.floor(elapsedMinutes / 60)}h ago`}</span><span><MessageCircle size={13}/>{question.explanationCount} {question.explanationCount === 1 ? 'explanation' : 'explanations'}</span><span className={`status-chip ${row.status === 'solved' ? 'solved' : ''}`}><i/>{statusLabel}</span></div></div>
  </button>
}

function QuestionDetails({ questionId, currentUserId, currentRole, onBack, onNotify, onChanged }: {
  questionId: string
  currentUserId: string
  currentRole: AppRole
  onBack: () => void
  onNotify: (message: string) => void
  onChanged: () => void
}) {
  const [data, setData] = useState<QuestionDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busyId, setBusyId] = useState('')
  const [editing, setEditing] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState(false)

  async function reload() {
    setLoading(true)
    setError('')
    try {
      setData(await getQuestionDetail(questionId))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This question could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void reload() }, [questionId, currentUserId, retry])

  async function handleVote(explanationId: string) {
    setBusyId(explanationId)
    try {
      const voted = await toggleHelpfulVote(explanationId)
      await reload()
      onNotify(voted ? 'Marked helpful. Thanks for supporting your peer!' : 'Your helpful vote was removed.')
    } catch (caught) {
      onNotify(caught instanceof Error ? caught.message : 'Your vote could not be saved.')
    } finally { setBusyId('') }
  }

  if (loading) return <div className="detail-page"><button className="back-link" onClick={onBack}>← Back to questions</button><div className="empty-state"><LoaderCircle className="auth-spinner" size={22}/><b>Loading question…</b></div></div>
  if (error || !data) return <div className="detail-page"><button className="back-link" onClick={onBack}>← Back to questions</button><div className="empty-state"><b>Question unavailable</b><p>{error || 'This question could not be loaded.'}</p><button className="text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></div></div>

  const { question, explanations } = data
  const { row } = question
  const owner = row.author_id === currentUserId
  const myExplanation = explanations.find(item => item.row.author_id === currentUserId)
  const authorName = question.author?.display_name ?? 'PeerSolve student'
  const initials = authorName.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const canAnswer = currentRole === 'student' && (row.status === 'open' || row.status === 'answered')
  const canEditQuestion = currentRole === 'student' && owner && row.status === 'open' && explanations.length === 0

  return <div className="detail-page">
    <button className="back-link" onClick={onBack}>← Back to questions</button>
    <div className="detail-page-actions">{canEditQuestion && <button className="text-button" type="button" onClick={() => setEditingQuestion(true)}>Edit question</button>}{currentRole === 'student' && !owner && <ReportContentButton contentType="question" contentId={row.id}/>}</div>
    <div className="detail-grid"><article className="detail-main">
      <div className="detail-card"><div className="question-top"><div className="question-tags"><span className={`subject-dot ${question.subjectName.toLowerCase().replace(/ /g, '-')}`}/><span>{question.subjectName}</span><span className="tag-sep">·</span><span>{question.topicName}</span><span className={`difficulty ${row.difficulty}`}>{row.difficulty}</span></div><span className={`status-chip ${row.status === 'solved' ? 'solved' : ''}`}><i/>{row.status}</span></div>
        <h1>{row.title}</h1><p className="detail-description">{row.description}</p>{row.attempt && <div className="attempt-box"><b>What I’ve tried</b><p>{row.attempt}</p></div>}
        <div className="detail-byline"><div className="author-line"><span className="avatar avatar-blue">{initials}</span><span><b>{authorName}</b><small>{question.author?.username ? `@${question.author.username}` : 'Student'}</small></span></div><span><Clock3 size={14}/> {new Date(row.created_at).toLocaleDateString()}</span></div>
      </div>
      <div className="explanations-head"><div><h2>Explanations <span>{explanations.length}</span></h2><p>Understanding the why is what matters.</p></div><span className="review-note"><ShieldCheck size={15}/> The question owner can accept a helpful explanation</span></div>
      {explanations.length ? explanations.map(explanation => {
        const author = explanation.author?.display_name ?? 'PeerSolve student'
        const own = explanation.row.author_id === currentUserId
        const canDelete = own || currentRole === 'moderator' || currentRole === 'admin'
        return <div className="explanation-card" key={explanation.row.id}>
          <div className="explanation-author"><span className="avatar avatar-green">{author.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()}</span><span><b>{author}</b><small>{explanation.row.is_selected ? <i className="accepted-label"><CheckCircle2 size={12}/> Accepted by question owner</i> : own ? 'Your explanation' : 'Student explanation'}</small></span><span className="explain-time">{new Date(explanation.row.created_at).toLocaleDateString()}</span></div>
          <p>{explanation.row.content}</p>
          {!!explanation.steps.length && <div className="step-work"><b>Step by step</b><ol>{explanation.steps.map((step: ExplanationStepRow) => <li key={step.id}><strong>{step.title}</strong><br/>{step.content}</li>)}</ol></div>}
          <div className="explanation-actions">
            {currentRole === 'student' && <button disabled={own || busyId === explanation.row.id} onClick={() => void handleVote(explanation.row.id)}><ThumbsUp size={15}/>{explanation.hasVoted ? 'Helpful' : 'Helpful'} <b>{explanation.row.helpful_count}</b>{explanation.hasVoted ? ' · voted' : ''}</button>}
            {currentRole === 'student' && owner && !own && !explanation.row.is_selected && row.status !== 'closed' && <button className="select-best" disabled={busyId === explanation.row.id} onClick={async () => {
              setBusyId(explanation.row.id)
              try { await acceptExplanation(row.id, explanation.row.id); await reload(); onChanged(); onNotify('Explanation accepted. The question is now solved.') }
              catch (caught) { onNotify(caught instanceof Error ? caught.message : 'The explanation could not be accepted.') }
              finally { setBusyId('') }
            }}><CheckCircle2 size={15}/> This helped me</button>}
            {currentRole === 'student' && !own && <ReportContentButton contentType="explanation" contentId={explanation.row.id}/>}
            {canDelete && <button className="delete-explanation" disabled={busyId === explanation.row.id} onClick={async () => {
              if (!window.confirm('Delete this explanation? This cannot be undone.')) return
              setBusyId(explanation.row.id)
              try { await deleteExplanation(explanation.row.id); await reload(); onChanged(); onNotify('Explanation deleted.') }
              catch (caught) { onNotify(caught instanceof Error ? caught.message : 'The explanation could not be deleted.') }
              finally { setBusyId('') }
            }}><Trash2 size={14}/> Delete</button>}
          </div>
          {currentRole === 'student' && own && !explanation.row.is_selected && !explanation.hasVoted && explanation.row.ai_review_status !== 'approved' && !editing && <button className="text-button edit-explanation" onClick={() => setEditing(true)}>Edit explanation</button>}
        </div>
      }) : <div className="empty-explanation"><span className="empty-icon"><Lightbulb size={19}/></span><b>No explanations yet</b><p>Share a clear explanation to help this student understand.</p></div>}

      {editing && myExplanation ? <ExplanationComposer
        initialContent={myExplanation.row.content}
        initialSteps={myExplanation.steps.map(step => ({ title: step.title, content: step.content }))}
        submitting={busyId === 'edit'}
        onCancel={() => setEditing(false)}
        onSubmit={async (content, steps) => {
          setBusyId('edit')
          try { await editExplanation(myExplanation.row.id, content, steps); setEditing(false); await reload(); onChanged(); onNotify('Your explanation was updated.') }
          catch (caught) { onNotify(caught instanceof Error ? caught.message : 'The explanation could not be updated.') }
          finally { setBusyId('') }
        }}
      /> : canAnswer && !myExplanation ? <ExplanationComposer
        submitting={busyId === 'submit'}
        onCancel={onBack}
        onSubmit={async (content, steps) => {
          setBusyId('submit')
          try { await submitExplanation(row.id, content, steps); await reload(); onChanged(); onNotify('Your explanation was submitted.') }
          catch (caught) { onNotify(caught instanceof Error ? caught.message : 'Your explanation could not be submitted.') }
          finally { setBusyId('') }
        }}
      /> : myExplanation ? <div className="empty-explanation"><b>You have submitted an explanation</b><p>This question allows one explanation per student. You can edit it while it is pending and has no helpful votes.</p></div> : <div className="empty-explanation"><b>This question is {row.status}</b><p>New explanations are not being accepted.</p></div>}
    </article>
    <aside className="detail-rail"><div className="bounty-card"><span className="bounty-icon"><Zap size={18} fill="currentColor"/></span><span className="tiny-label">QUESTION BOUNTY</span><b>{row.xp_reward} XP</b><p>This is the question’s suggested bounty. No XP is awarded in this workflow.</p><div className="bounty-line"/><div className="bounty-stat"><MessageCircle size={15}/>{explanations.length} explanations</div><div className="bounty-stat"><Users size={15}/>{question.subjectName}</div></div><div className="tip-card"><span><Lightbulb size={17}/></span><div><b>A good explanation</b><p>Focus on the “why”, show each step, and use words a classmate would understand.</p></div></div></aside></div>
      {editingQuestion && <QuestionEditor question={row} onCancel={() => setEditingQuestion(false)} onSave={async draft => {
        await updateQuestion(row.id, draft, currentUserId)
        setEditingQuestion(false)
        await reload()
        onChanged()
        onNotify('Your question was updated.')
      }} />}
  </div>
}

function ExplanationComposer({ initialContent = '', initialSteps = [{ title: '', content: '' }], submitting, onCancel, onSubmit }: {
  initialContent?: string
  initialSteps?: ExplanationStepDraft[]
  submitting: boolean
  onCancel: () => void
  onSubmit: (content: string, steps: ExplanationStepDraft[]) => Promise<void>
}) {
  const [content, setContent] = useState(initialContent)
  const [steps, setSteps] = useState<ExplanationStepDraft[]>(initialSteps)
  const [error, setError] = useState('')
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const cleanSteps = steps.map(step => ({ title: step.title.trim(), content: step.content.trim() }))
    if (content.trim().length < 15) { setError('Add at least 15 characters so your reasoning is clear.'); return }
    if (!cleanSteps.length || cleanSteps.length > 12 || cleanSteps.some(step => !step.title || !step.content)) { setError('Give each step a short title and explanation. Use 1–12 steps.'); return }
    await onSubmit(content.trim(), cleanSteps)
  }
  return <form className="answer-editor step-composer" onSubmit={event => void submit(event)}>
    <div className="editor-heading"><span className="avatar avatar-me">You</span><div><b>{initialContent ? 'Edit your explanation' : 'Share how you’d solve it'}</b><small>Explain the steps so it really clicks.</small></div></div>
    <label className="step-field-label">Explanation<textarea rows={3} maxLength={6000} value={content} onChange={event => setContent(event.target.value)} placeholder="Explain the idea in your own words…"/></label>
    <div className="step-editor-heading"><b>Solution steps</b><button type="button" className="text-button" disabled={steps.length >= 12} onClick={() => setSteps(current => [...current, { title: '', content: '' }])}><Plus size={14}/> Add step</button></div>
    {steps.map((step, index) => <div className="step-editor-row" key={index}><label>Step {index + 1} title<input maxLength={120} value={step.title} onChange={event => setSteps(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} placeholder="e.g. Identify the known values"/></label><label>Step {index + 1} explanation<textarea maxLength={4000} rows={2} value={step.content} onChange={event => setSteps(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, content: event.target.value } : item))} placeholder="Explain what to do and why…"/></label><button type="button" className="step-remove" disabled={steps.length <= 1} onClick={() => setSteps(current => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove step ${index + 1}`}>Remove</button></div>)}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="editor-tools"><span className="ai-pending"><ShieldCheck size={13}/> This explanation is not AI reviewed</span><span><button type="button" className="auth-secondary" onClick={onCancel}>Cancel</button><button className="primary-button" disabled={submitting}>{submitting ? <><LoaderCircle size={15} className="auth-spinner"/> Saving…</> : <>{initialContent ? 'Save changes' : 'Submit explanation'} <Send size={15}/></>}</button></span></div>
  </form>
}

function QuestionEditor({ question, onCancel, onSave }: {
  question: QuestionDetailData['question']['row']
  onCancel: () => void
  onSave: (draft: QuestionDraft) => Promise<void>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [catalog, setCatalog] = useState<{ subjects: SubjectRow[]; topics: TopicRow[] }>({ subjects: [], topics: [] })
  const [title, setTitle] = useState(question.title)
  const [description, setDescription] = useState(question.description)
  const [subjectId, setSubjectId] = useState(question.subject_id)
  const [topicId, setTopicId] = useState(question.topic_id ?? '')
  const [difficulty, setDifficulty] = useState<Difficulty>(question.difficulty)
  const [attempt, setAttempt] = useState(question.attempt ?? '')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const topics = catalog.topics.filter(topic => topic.subject_id === subjectId)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    let active = true
    getQuestionCatalog().then(value => { if (active) setCatalog(value) })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Subjects could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false; if (dialog?.open) dialog.close() }
  }, [])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('')
    if (title.trim().length < 8 || description.trim().length < 15 || !subjectId) {
      setError('Add a clear title and question, then choose a subject.')
      return
    }
    setSaving(true)
    try {
      await onSave({ title, description, subject_id: subjectId, topic_id: topicId || null, difficulty, academic_level: question.academic_level, attempt: attempt || null })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The question could not be updated.')
    } finally { setSaving(false) }
  }

  return <dialog className="question-editor-dialog" ref={dialogRef} aria-labelledby="edit-question-title" onCancel={event => { event.preventDefault(); onCancel() }}>
    <form className="ask-modal" onSubmit={event => void submit(event)}>
      <div className="modal-header"><div><span className="eyebrow"><ShieldCheck size={13}/> QUESTION OWNER</span><h2 id="edit-question-title">Edit your question</h2><p>Questions can only be edited before anyone responds.</p></div><button type="button" className="close-button" onClick={onCancel} aria-label="Close question editor">×</button></div>
      <div className="form-scroll">
        <label className="field-label">Question title<input required minLength={8} maxLength={120} value={title} onChange={event => setTitle(event.target.value)}/></label>
        <label className="field-label">Question details<textarea required minLength={15} maxLength={4000} rows={4} value={description} onChange={event => setDescription(event.target.value)}/></label>
        <div className="form-row"><label className="field-label">Subject<select required disabled={loading} value={subjectId} onChange={event => { setSubjectId(event.target.value); setTopicId('') }}><option value="">Choose a subject</option>{catalog.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="field-label">Topic<select disabled={loading} value={topicId} onChange={event => setTopicId(event.target.value)}><option value="">General question</option>{topics.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></div>
        <div className="form-row"><label className="field-label">Difficulty<select value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label><label className="field-label">What have you tried?<input maxLength={4000} value={attempt} onChange={event => setAttempt(event.target.value)}/></label></div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-footer"><span><ShieldCheck size={15}/> Bounty stays database-controlled</span><span><button type="button" className="auth-secondary" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={saving || loading || !catalog.subjects.length}>{saving ? 'Saving…' : 'Save question'}</button></span></div>
    </form>
  </dialog>
}

export function AskQuestionModal({ open, userId, profile, onClose, onCreated }: {
  open: boolean
  userId: string
  profile: ProfileRow
  onClose: () => void
  onCreated: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [catalog, setCatalog] = useState<{ subjects: SubjectRow[]; topics: TopicRow[] }>({ subjects: [], topics: [] })
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty>('medium')
  const [attempt, setAttempt] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const topics = catalog.topics.filter(topic => topic.subject_id === subjectId)

  useEffect(() => {
    if (!open) return
    setError('')
    getQuestionCatalog().then(value => {
      setCatalog(value)
      setSubjectId(current => current || value.subjects[0]?.id || '')
    }).catch(caught => setError(caught instanceof Error ? caught.message : 'Subjects could not be loaded.'))
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (open && dialog && !dialog.open) dialog.showModal()
    if (!open && dialog?.open) dialog.close()
    return () => { if (dialog?.open) dialog.close() }
  }, [open])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (title.trim().length < 8 || description.trim().length < 15 || !subjectId) {
      setError('Add a clear title and question, then choose a subject.')
      return
    }
    setSubmitting(true)
    try {
      await createQuestion({
        title, description, subject_id: subjectId, topic_id: topicId || null, difficulty,
        academic_level: profile.academic_level, attempt: attempt || null,
      }, userId)
      setTitle(''); setDescription(''); setAttempt(''); setTopicId('')
      onCreated()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your question could not be posted.')
    } finally { setSubmitting(false) }
  }

  if (!open) return null
  const rewardHint = difficulty === 'easy' ? 15 : difficulty === 'medium' ? 25 : 40
  return <dialog className="ask-question-dialog" ref={dialogRef} aria-labelledby="ask-question-title" onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === dialogRef.current) onClose() }}><form className="ask-modal" onSubmit={event => void submit(event)}>
    <div className="modal-header"><div><span className="eyebrow"><ShieldCheck size={13}/> ASK YOUR COMMUNITY</span><h2 id="ask-question-title">Post a question</h2><p>Someone in your community can help you figure it out.</p></div><button type="button" className="close-button" onClick={onClose} aria-label="Close">×</button></div>
    <div className="form-scroll"><label className="field-label">Question title <span>Make it clear and specific</span><input required minLength={8} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. How do I solve this quadratic equation?"/></label>
      <label className="field-label">What are you stuck on?<span>Include the full question so others can follow along</span><textarea required minLength={15} maxLength={4000} value={description} onChange={event => setDescription(event.target.value)} placeholder="Type out the question or explain what is confusing you…" rows={4}/></label>
      <div className="form-row"><label className="field-label">Subject<select required value={subjectId} onChange={event => { setSubjectId(event.target.value); setTopicId('') }}><option value="">Choose a subject</option>{catalog.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="field-label">Topic<select value={topicId} onChange={event => setTopicId(event.target.value)}><option value="">General question</option>{topics.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
      <div className="form-row"><label className="field-label">Difficulty<select value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label><label className="field-label">What have you tried? <span>Optional</span><input maxLength={4000} value={attempt} onChange={event => setAttempt(event.target.value)} placeholder="Share any working or ideas you've tried…"/></label></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="reward-hint"><span className="reward-hint-icon"><Zap size={16} fill="currentColor"/></span><span><b>{rewardHint} XP suggested bounty</b><small>The database derives the bounty from difficulty. This does not award XP.</small></span><ShieldCheck size={17} className="secure-icon"/></div>
    </div><div className="modal-footer"><span><ShieldCheck size={15}/> Your profile stays private</span><button className="primary-button" type="submit" disabled={submitting || !catalog.subjects.length}>{submitting ? <><LoaderCircle size={15} className="auth-spinner"/> Posting…</> : <>Post question <ArrowRight size={16}/></>}</button></div>
  </form></dialog>
}
