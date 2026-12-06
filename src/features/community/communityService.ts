import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  BadgeRow,
  Database,
  ModerationReportRow,
  ModerationReportStatus,
  NotificationRow,
  SchoolRow,
  StudentBadgeRow,
} from '../../lib/database.types'
import { supabase } from '../../lib/supabase'

export type ActivityItem = {
  id: string
  title: string
  detail: string
  createdAt: string
  questionId: string | null
}

export type EarnedBadge = { badge: BadgeRow; earnedAt: string }

export type ModerationReportView = {
  row: ModerationReportRow
  content: {
    title: string
    detail: string
    questionId: string | null
    explanationId: string | null
  }
}

function client(): SupabaseClient<Database> {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

function fail(): never {
  throw new Error('We could not load this information. Check your connection and try again.')
}

export async function getVerifiedSchoolName(schoolId: string | null): Promise<string | null> {
  if (!schoolId) return null
  const { data, error } = await client().from('schools').select('name, country').eq('id', schoolId).eq('verification_status', 'verified').maybeSingle()
  if (error) fail()
  return data ? `${data.name} · ${data.country}` : null
}

export async function getVerifiedSchools(): Promise<Pick<SchoolRow, 'id' | 'name' | 'country'>[]> {
  const { data, error } = await client().from('schools').select('id, name, country')
    .eq('verification_status', 'verified').order('name')
  if (error) fail()
  return data ?? []
}

export async function getRecentActivity(userId: string): Promise<ActivityItem[]> {
  const db = client()
  const [questionResult, explanationResult, notificationResult] = await Promise.all([
    db.from('questions').select('id, title, created_at').eq('author_id', userId).order('created_at', { ascending: false }).limit(8),
    db.from('explanations').select('id, question_id, created_at').eq('author_id', userId).order('created_at', { ascending: false }).limit(8),
    db.from('notifications').select('*').eq('recipient_id', userId).order('created_at', { ascending: false }).limit(8),
  ])
  if (questionResult.error) fail()
  if (explanationResult.error) fail()
  if (notificationResult.error) fail()

  const explanations = explanationResult.data ?? []
  const questionIds = [...new Set(explanations.map(item => item.question_id))]
  const titleByQuestion = new Map<string, string>()
  if (questionIds.length) {
    const { data, error } = await db.from('questions').select('id, title').in('id', questionIds)
    if (error) fail()
    for (const question of data ?? []) titleByQuestion.set(question.id, question.title)
  }

  const activities: ActivityItem[] = [
    ...(questionResult.data ?? []).map(question => ({
      id: `question-${question.id}`,
      title: 'You posted a question',
      detail: question.title,
      createdAt: question.created_at,
      questionId: question.id,
    })),
    ...explanations.map(explanation => ({
      id: `explanation-${explanation.id}`,
      title: 'You shared an explanation',
      detail: titleByQuestion.get(explanation.question_id) ?? 'Question details are unavailable',
      createdAt: explanation.created_at,
      questionId: explanation.question_id,
    })),
    ...(notificationResult.data ?? []).map(notification => ({
      id: `notification-${notification.id}`,
      title: activityTitle(notification),
      detail: notification.message,
      createdAt: notification.created_at,
      questionId: notification.related_question_id,
    })),
  ]
  return activities.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 8)
}

function activityTitle(notification: NotificationRow): string {
  switch (notification.type) {
    case 'explanation_received': return 'A question received an explanation'
    case 'explanation_accepted': return 'Your explanation was accepted'
    case 'explanation_helpful': return 'Your explanation was marked helpful'
    default: return 'PeerSolve update'
  }
}

export async function getMyNotifications(userId: string): Promise<NotificationRow[]> {
  const { data, error } = await client().from('notifications').select('*')
    .eq('recipient_id', userId).order('created_at', { ascending: false }).limit(30)
  if (error) fail()
  return data ?? []
}

export async function markNotificationRead(notificationId: string, userId: string): Promise<void> {
  const { error } = await client().from('notifications').update({ is_read: true })
    .eq('id', notificationId).eq('recipient_id', userId)
  if (error) throw new Error('That notification could not be marked as read. Please try again.')
}

export async function getMyEarnedBadges(userId: string): Promise<EarnedBadge[]> {
  const db = client()
  const { data: earnedRows, error: earnedError } = await db.from('student_badges')
    .select('id, student_id, badge_id, earned_at').eq('student_id', userId).order('earned_at', { ascending: false })
  if (earnedError) fail()
  const earned = (earnedRows ?? []) as StudentBadgeRow[]
  if (!earned.length) return []
  const { data: badges, error: badgeError } = await db.from('badges').select('*')
    .in('id', earned.map(item => item.badge_id))
  if (badgeError) fail()
  const badgeById = new Map((badges ?? []).map((badge: BadgeRow) => [badge.id, badge]))
  return earned.flatMap(item => {
    const badge = badgeById.get(item.badge_id)
    return badge ? [{ badge, earnedAt: item.earned_at }] : []
  })
}

export async function submitContentReport(input: {
  contentType: 'question' | 'explanation'
  contentId: string
  category: 'spam' | 'harassment' | 'inappropriate' | 'misleading' | 'other'
  reason: string
}): Promise<boolean> {
  const { data, error } = await client().rpc('submit_moderation_report', {
    p_content_type: input.contentType,
    p_content_id: input.contentId,
    p_category: input.category,
    p_reason: input.reason.trim(),
  })
  if (error) throw new Error(reportError(error.code))
  return data
}

function reportError(code?: string): string {
  if (code === '42501') return 'You cannot report your own content or use this action with this account.'
  if (code === 'P0002') return 'That content is no longer available to report.'
  if (code === '22023') return 'Check the report category and add at least five characters of detail.'
  return 'Your report could not be submitted. Please try again.'
}

export async function getModerationReports(): Promise<ModerationReportView[]> {
  const db = client()
  const { data, error } = await db.from('moderation_reports').select('*')
    .in('status', ['open', 'reviewing']).order('created_at', { ascending: true }).limit(100)
  if (error) fail()
  const reports = (data ?? []) as ModerationReportRow[]
  const questionIds = reports.filter(row => row.reported_content_type === 'question').map(row => row.reported_content_id)
  const explanationIds = reports.filter(row => row.reported_content_type === 'explanation').map(row => row.reported_content_id)
  const [questionsResult, explanationsResult] = await Promise.all([
    questionIds.length ? db.from('questions').select('id, title, description').in('id', questionIds) : Promise.resolve({ data: [], error: null }),
    explanationIds.length ? db.from('explanations').select('id, question_id, content').in('id', explanationIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (questionsResult.error) fail()
  if (explanationsResult.error) fail()
  const questionById = new Map((questionsResult.data ?? []).map(row => [row.id, row]))
  const explanationById = new Map((explanationsResult.data ?? []).map(row => [row.id, row]))
  return reports.map(row => {
    if (row.reported_content_type === 'question') {
      const question = questionById.get(row.reported_content_id)
      return { row, content: question
        ? { title: question.title, detail: question.description, questionId: question.id, explanationId: null }
        : { title: 'Question no longer available', detail: '', questionId: null, explanationId: null } }
    }
    const explanation = explanationById.get(row.reported_content_id)
    return { row, content: explanation
      ? { title: 'Reported explanation', detail: explanation.content, questionId: explanation.question_id, explanationId: explanation.id }
      : { title: 'Explanation no longer available', detail: '', questionId: null, explanationId: null } }
  })
}

export async function reviewModerationReport(reportId: string, status: Extract<ModerationReportStatus, 'reviewing' | 'resolved' | 'dismissed'>): Promise<void> {
  const { error } = await client().rpc('review_moderation_report', { p_report_id: reportId, p_status: status })
  if (error) throw new Error(reportError(error.code))
}
