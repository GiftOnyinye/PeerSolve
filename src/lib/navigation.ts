export type AppSection = 'Home' | 'Explore questions' | 'My questions' | 'Answer questions' | 'Leaderboard' | 'Achievements' | 'My profile' | 'Moderation'

const sectionPaths: Record<AppSection, string> = {
  Home: '/',
  'Explore questions': '/questions',
  'My questions': '/my-questions',
  'Answer questions': '/answer-questions',
  Leaderboard: '/leaderboard',
  Achievements: '/achievements',
  'My profile': '/profile',
  Moderation: '/moderation',
}

const sectionsByPath = new Map(Object.entries(sectionPaths).map(([label, path]) => [path, label as AppSection]))

export function getSectionForPath(pathname: string): AppSection {
  if (getQuestionIdFromPath(pathname)) return 'Explore questions'
  return sectionsByPath.get(pathname) ?? 'Home'
}

export function pathForSection(section: AppSection): string {
  return sectionPaths[section]
}

export function getQuestionIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/questions\/([^/]+)\/?$/)
  if (!match) return null
  try { return decodeURIComponent(match[1]) } catch { return match[1] }
}

export function getQuestionReturnPath(search: string): string {
  const from = new URLSearchParams(search).get('from')
  return from && ['/', '/questions', '/my-questions', '/answer-questions'].includes(from) ? from : '/questions'
}

export function isKnownAppPath(pathname: string): boolean {
  return sectionsByPath.has(pathname) || getQuestionIdFromPath(pathname) !== null
}
