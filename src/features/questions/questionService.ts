import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AuthorSummary,
  Database,
  Difficulty,
  ExplanationRow,
  ExplanationStepRow,
  QuestionInsert,
  QuestionRow,
  SubjectRow,
  TopicRow,
} from '../../lib/database.types'
import { supabase } from '../../lib/supabase'

export type QuestionCardData = {
  row: QuestionRow
  subjectName: string
  topicName: string
  author: AuthorSummary | null
  explanationCount: number
}

export type ExplanationView = {
  row: ExplanationRow
  steps: ExplanationStepRow[]
  author: AuthorSummary | null
  hasVoted: boolean
}

export type QuestionDetailData = {
  question: QuestionCardData
  explanations: ExplanationView[]
}

export type QuestionDraft = {
  title: string
  description: string
  subject_id: string
  topic_id: string | null
  difficulty: Difficulty
  academic_level: string | null
  attempt: string | null
}

export type DashboardSummary = {
  questionsPosted: number
  questionsSolved: number
  explanationsSubmitted: number
}

export type ExplanationStepDraft = { title: string; content: string }

export type QuestionListFilters = {
  mode?: 'all' | 'mine' | 'help'
  userId?: string
  subjectId?: string | null
  topicId?: string | null
  difficulty?: Difficulty | null
  unanswered?: boolean
  search?: string
  sort?: 'newest' | 'highest_xp' | 'easiest'
}

function client(): SupabaseClient<Database> {
  if (!supabase) throw new Error('Supabase is not configured. Add the local Supabase API URL and publishable key to .env.')
  return supabase
}

function friendlyDatabaseError(message: string, code?: string): string {
  if (code === '23505' || message.toLowerCase().includes('duplicate key')) {
    return 'You have already submitted an explanation for this question.'
  }
  if (code === '42501') return 'This action is not allowed for your account.'
  if (code === 'P0002') return 'This question or explanation is no longer available.'
  if (message.toLowerCase().includes('closed') || message.toLowerCase().includes('no longer accepting')) {
    return 'This question is no longer accepting explanations.'
  }
  return 'We could not complete that request. Check your connection and try again.'
}

function fail(error: { message: string; code?: string }): never {
  throw new Error(friendlyDatabaseError(error.message, error.code))
}

async function loadCatalog(db: SupabaseClient<Database>): Promise<{ subjects: SubjectRow[]; topics: TopicRow[] }> {
  const [subjectResult, topicResult] = await Promise.all([
    db.from('subjects').select('id, name, description').order('name'),
    db.from('topics').select('id, subject_id, name').order('name'),
  ])
  if (subjectResult.error) fail(subjectResult.error)
  if (topicResult.error) fail(topicResult.error)
  return { subjects: subjectResult.data ?? [], topics: topicResult.data ?? [] }
}

async function loadAuthors(db: SupabaseClient<Database>, ids: string[]): Promise<Map<string, AuthorSummary>> {
  const uniqueIds = [...new Set(ids)]
  if (!uniqueIds.length) return new Map()
  const chunks: string[][] = []
  for (let offset = 0; offset < uniqueIds.length; offset += 100) chunks.push(uniqueIds.slice(offset, offset + 100))
  const results = await Promise.all(chunks.map(chunk => db.rpc('get_student_summaries', { p_student_ids: chunk })))
  const authors = new Map<string, AuthorSummary>()
  for (const result of results) {
    if (result.error) fail(result.error)
    for (const author of result.data ?? []) authors.set(author.id, author)
  }
  return authors
}

async function loadMyHelpfulVotes(db: SupabaseClient<Database>, explanationIds: string[]): Promise<Set<string>> {
  const chunks: string[][] = []
  for (let offset = 0; offset < explanationIds.length; offset += 100) chunks.push(explanationIds.slice(offset, offset + 100))
  const results = await Promise.all(chunks.map(chunk => db.rpc('get_my_helpful_votes', { p_explanation_ids: chunk })))
  const ids = new Set<string>()
  for (const result of results) {
    if (result.error) fail(result.error)
    for (const vote of result.data ?? []) ids.add(vote.explanation_id)
  }
  return ids
}

function mapQuestion(
  row: QuestionRow,
  subjects: SubjectRow[],
  topics: TopicRow[],
  authors: Map<string, AuthorSummary>,
  explanationCount: number,
): QuestionCardData {
  const subject = subjects.find(item => item.id === row.subject_id)
  const topic = topics.find(item => item.id === row.topic_id)
  return {
    row,
    subjectName: subject?.name ?? 'Subject unavailable',
    topicName: topic?.name ?? 'General question',
    author: authors.get(row.author_id) ?? null,
    explanationCount,
  }
}

export async function listQuestions(offset = 0, pageSize = 100, filters: QuestionListFilters = {}): Promise<QuestionCardData[]> {
  const db = client()
  let questionQuery = db.from('questions').select('*')
  if (filters.sort === 'highest_xp') questionQuery = questionQuery.order('xp_reward', { ascending: false })
  else if (filters.sort === 'easiest') questionQuery = questionQuery.order('xp_reward', { ascending: true })
  else questionQuery = questionQuery.order('created_at', { ascending: false })
  if (filters.mode === 'mine' && filters.userId) questionQuery = questionQuery.eq('author_id', filters.userId)
  if (filters.mode === 'help' && filters.userId) questionQuery = questionQuery.neq('author_id', filters.userId).in('status', ['open', 'answered'])
  if (filters.unanswered) questionQuery = questionQuery.eq('status', 'open')
  if (filters.subjectId) questionQuery = questionQuery.eq('subject_id', filters.subjectId)
  if (filters.topicId) questionQuery = questionQuery.eq('topic_id', filters.topicId)
  if (filters.difficulty) questionQuery = questionQuery.eq('difficulty', filters.difficulty)
  const search = filters.search?.trim().replace(/[\r\n]+/g, ' ').slice(0, 120)
  if (search) {
    const escaped = search.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const pattern = `"%${escaped}%"`
    questionQuery = questionQuery.or(`title.ilike.${pattern},description.ilike.${pattern}`)
  }
  const [questionResult, catalog] = await Promise.all([
    questionQuery.range(offset, offset + pageSize - 1),
    loadCatalog(db),
  ])
  if (questionResult.error) fail(questionResult.error)
  const rows = questionResult.data ?? []
  if (!rows.length) return []

  const ids = rows.map(row => row.id)
  const [explanationResult, authors] = await Promise.all([
    db.from('explanations').select('question_id').in('question_id', ids),
    loadAuthors(db, rows.map(row => row.author_id)),
  ])
  if (explanationResult.error) fail(explanationResult.error)
  const counts = new Map<string, number>()
  for (const explanation of explanationResult.data ?? []) {
    counts.set(explanation.question_id, (counts.get(explanation.question_id) ?? 0) + 1)
  }
  return rows.map(row => mapQuestion(row, catalog.subjects, catalog.topics, authors, counts.get(row.id) ?? 0))
}

export async function getQuestionDetail(questionId: string): Promise<QuestionDetailData> {
  const db = client()
  const { data: row, error: questionError } = await db
    .from('questions')
    .select('*')
    .eq('id', questionId)
    .single()
  if (questionError) fail(questionError)

  const [catalog, explanationResult] = await Promise.all([
    loadCatalog(db),
    db.from('explanations').select('*').eq('question_id', questionId).order('created_at'),
  ])
  if (explanationResult.error) fail(explanationResult.error)
  const explanationRows = explanationResult.data ?? []
  const explanationIds = explanationRows.map(item => item.id)
  const [authorMap, stepResult, votedIds] = await Promise.all([
    loadAuthors(db, [row.author_id, ...explanationRows.map(item => item.author_id)]),
    explanationIds.length
      ? db.from('explanation_steps').select('*').in('explanation_id', explanationIds).order('step_number')
      : Promise.resolve({ data: [], error: null }),
    explanationIds.length ? loadMyHelpfulVotes(db, explanationIds) : Promise.resolve(new Set<string>()),
  ])
  if (stepResult.error) fail(stepResult.error)
  const stepsByExplanation = new Map<string, ExplanationStepRow[]>()
  for (const step of stepResult.data ?? []) {
    const current = stepsByExplanation.get(step.explanation_id) ?? []
    current.push(step)
    stepsByExplanation.set(step.explanation_id, current)
  }
  return {
    question: mapQuestion(row, catalog.subjects, catalog.topics, authorMap, explanationRows.length),
    explanations: explanationRows.map(explanation => ({
      row: explanation,
      steps: stepsByExplanation.get(explanation.id) ?? [],
      author: authorMap.get(explanation.author_id) ?? null,
      hasVoted: votedIds.has(explanation.id),
    })),
  }
}

export async function getQuestionCatalog(): Promise<{ subjects: SubjectRow[]; topics: TopicRow[] }> {
  return loadCatalog(client())
}

export async function getDashboardSummary(userId: string): Promise<DashboardSummary> {
  const db = client()
  const [posted, solved, explanations] = await Promise.all([
    db.from('questions').select('id', { count: 'exact', head: true }).eq('author_id', userId),
    db.from('questions').select('id', { count: 'exact', head: true }).eq('author_id', userId).eq('status', 'solved'),
    db.from('explanations').select('id', { count: 'exact', head: true }).eq('author_id', userId),
  ])
  if (posted.error) fail(posted.error)
  if (solved.error) fail(solved.error)
  if (explanations.error) fail(explanations.error)
  return {
    questionsPosted: posted.count ?? 0,
    questionsSolved: solved.count ?? 0,
    explanationsSubmitted: explanations.count ?? 0,
  }
}

export async function createQuestion(draft: QuestionDraft, authorId: string): Promise<void> {
  const insert: QuestionInsert = {
    author_id: authorId,
    title: draft.title.trim(),
    description: draft.description.trim(),
    subject_id: draft.subject_id,
    topic_id: draft.topic_id,
    difficulty: draft.difficulty,
    academic_level: draft.academic_level,
    attempt: draft.attempt?.trim() || null,
  }
  const { error } = await client().from('questions').insert(insert)
  if (error) fail(error)
}

export async function updateQuestion(questionId: string, draft: QuestionDraft, authorId: string): Promise<void> {
  const { data, error } = await client().from('questions').update({
    title: draft.title.trim(),
    description: draft.description.trim(),
    subject_id: draft.subject_id,
    topic_id: draft.topic_id,
    difficulty: draft.difficulty,
    academic_level: draft.academic_level,
    attempt: draft.attempt?.trim() || null,
  }).eq('id', questionId).eq('author_id', authorId).select('id').maybeSingle()
  if (error) fail(error)
  if (!data) throw new Error('Only the owner can edit a question that is still open and has no explanations.')
}

export async function submitExplanation(
  questionId: string,
  content: string,
  steps: ExplanationStepDraft[],
): Promise<void> {
  const { error } = await client().rpc('submit_explanation', {
    p_question_id: questionId,
    p_content: content,
    p_steps: steps,
  })
  if (error) fail(error)
}

export async function editExplanation(
  explanationId: string,
  content: string,
  steps: ExplanationStepDraft[],
): Promise<void> {
  const { error } = await client().rpc('edit_explanation', {
    p_explanation_id: explanationId,
    p_content: content,
    p_steps: steps,
  })
  if (error) fail(error)
}

export async function toggleHelpfulVote(explanationId: string): Promise<boolean> {
  const { data, error } = await client().rpc('toggle_helpful_vote', { p_explanation_id: explanationId })
  if (error) fail(error)
  return data
}

export async function acceptExplanation(questionId: string, explanationId: string): Promise<void> {
  const { error } = await client().rpc('accept_question_explanation', {
    p_question_id: questionId,
    p_explanation_id: explanationId,
  })
  if (error) fail(error)
}

export async function deleteExplanation(explanationId: string): Promise<void> {
  const { error } = await client().rpc('delete_explanation', { p_explanation_id: explanationId })
  if (error) fail(error)
}
