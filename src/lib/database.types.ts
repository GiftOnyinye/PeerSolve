export type AppRole = 'student' | 'moderator' | 'admin'
export type QuestionStatus = 'open' | 'answered' | 'solved' | 'closed'
export type Difficulty = 'easy' | 'medium' | 'hard'

export type ProfileRow = {
  id: string
  username: string
  display_name: string
  avatar_url: string | null
  country: string | null
  school_id: string | null
  academic_level: string | null
  preferred_subjects: string[]
  role: AppRole
  xp: number
  created_at: string
}

export type SchoolRow = {
  id: string
  name: string
  country: string
  verification_status: 'pending' | 'verified' | 'rejected'
  created_at: string
}

export type SubjectRow = { id: string; name: string; description: string | null }
export type TopicRow = { id: string; subject_id: string; name: string }

export type QuestionRow = {
  id: string
  author_id: string
  title: string
  description: string
  image_urls: string[]
  subject_id: string
  topic_id: string | null
  academic_level: string | null
  difficulty: Difficulty
  xp_reward: number
  status: QuestionStatus
  attempt: string | null
  created_at: string
  updated_at: string
}

export type QuestionInsert = Pick<
  QuestionRow,
  'author_id' | 'title' | 'description' | 'subject_id' | 'difficulty'
> & Partial<Pick<QuestionRow, 'image_urls' | 'topic_id' | 'academic_level' | 'attempt'>>

export type ExplanationRow = {
  id: string
  question_id: string
  author_id: string
  content: string
  sketch_url: string | null
  voice_url: string | null
  ai_review_status: 'pending' | 'needs_improvement' | 'approved' | 'flagged'
  ai_quality_score: number | null
  helpful_count: number
  is_selected: boolean
  created_at: string
}

export type ExplanationStepRow = {
  id: string
  explanation_id: string
  step_number: number
  title: string
  content: string
}

export type VoteRow = {
  id: string
  explanation_id: string
  voter_id: string
  created_at: string
}

export type BadgeRow = {
  id: string
  name: string
  description: string
  icon: string
  xp_requirement: number
}

export type StudentBadgeRow = {
  id: string
  student_id: string
  badge_id: string
  earned_at: string
}

export type NotificationRow = {
  id: string
  recipient_id: string
  type: string
  message: string
  related_question_id: string | null
  is_read: boolean
  created_at: string
}

export type ModerationReportStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed'
export type ModerationReportRow = {
  id: string
  reporter_id: string
  reported_user_id: string | null
  reported_content_type: string
  reported_content_id: string
  reason: string
  status: ModerationReportStatus
  created_at: string
  reviewed_by: string | null
  reviewed_at: string | null
}

export type XpTransactionRow = {
  id: string
  student_id: string
  amount: number
  reason: string
  related_explanation_id: string | null
  created_at: string
}

export type AuthorSummary = Pick<ProfileRow, 'id' | 'username' | 'display_name' | 'avatar_url'>

type Table<Row, Insert, Update> = {
  Row: Row
  Insert: Insert
  Update: Update
  Relationships: []
}

type ProtectedTable<Row> = Table<Row, never, never>

export interface Database {
  public: {
    Tables: {
      profiles: Table<
        ProfileRow,
        Partial<Omit<ProfileRow, 'xp' | 'role' | 'created_at'>> & Pick<ProfileRow, 'id' | 'username' | 'display_name'>,
        Partial<Omit<ProfileRow, 'id' | 'xp' | 'role' | 'created_at'>>
      >
      schools: Table<
        SchoolRow,
        Partial<Omit<SchoolRow, 'id' | 'created_at'>> & Pick<SchoolRow, 'name' | 'country'>,
        Partial<Omit<SchoolRow, 'id' | 'created_at'>>
      >
      subjects: ProtectedTable<SubjectRow>
      topics: ProtectedTable<TopicRow>
      questions: Table<
        QuestionRow,
        QuestionInsert,
        Partial<Pick<QuestionRow, 'title' | 'description' | 'image_urls' | 'subject_id' | 'topic_id' | 'academic_level' | 'difficulty' | 'attempt'>>
      >
      explanations: ProtectedTable<ExplanationRow>
      explanation_steps: ProtectedTable<ExplanationStepRow>
      votes: ProtectedTable<VoteRow>
      badges: ProtectedTable<BadgeRow>
      student_badges: ProtectedTable<StudentBadgeRow>
      notifications: Table<NotificationRow, never, Pick<NotificationRow, 'is_read'>>
      moderation_reports: ProtectedTable<ModerationReportRow>
      xp_transactions: ProtectedTable<XpTransactionRow>
    }
    Views: Record<never, never>
    Functions: {
      get_student_summaries: { Args: { p_student_ids: string[] }; Returns: AuthorSummary[] }
      get_my_helpful_votes: { Args: { p_explanation_ids: string[] }; Returns: { explanation_id: string }[] }
      submit_explanation: {
        Args: { p_question_id: string; p_content: string; p_steps: { title: string; content: string }[] }
        Returns: string
      }
      edit_explanation: {
        Args: { p_explanation_id: string; p_content: string; p_steps: { title: string; content: string }[] }
        Returns: undefined
      }
      accept_question_explanation: { Args: { p_question_id: string; p_explanation_id: string }; Returns: undefined }
      delete_explanation: { Args: { p_explanation_id: string }; Returns: undefined }
      toggle_helpful_vote: { Args: { p_explanation_id: string }; Returns: boolean }
      submit_moderation_report: {
        Args: { p_content_type: 'question' | 'explanation'; p_content_id: string; p_category: 'spam' | 'harassment' | 'inappropriate' | 'misleading' | 'other'; p_reason: string }
        Returns: boolean
      }
      review_moderation_report: {
        Args: { p_report_id: string; p_status: 'reviewing' | 'resolved' | 'dismissed' }
        Returns: undefined
      }
    }
    Enums: {
      app_role: AppRole
      question_status: QuestionStatus
    }
    CompositeTypes: Record<never, never>
  }
}
