import type { CapabilitiesStore } from '@stuhelper/sdk/capabilities'
import {
  CommunityClient,
  type BoyaAttendanceMethod,
  type BoyaAttendanceStage,
  type BoyaAttendanceTag,
  type BoyaCourse,
  type BoyaDefaultSignType,
  type BoyaMaterial,
  type BoyaMaterialInput,
  type BoyaQrAttachment,
} from '@stuhelper/sdk/community'
import type { components } from '@stuhelper/sdk/generated/community'
import type { Messages } from '../i18n/index'
import type { Runtime } from './runtime'

type Schemas = components['schemas']
export type CommunityZone = Schemas['Zone']
export type CommunityChannel = Schemas['Channel']
export type CommunityPost = Schemas['Post']
export type CommunityComment = Schemas['Comment']
export type CreateCommunityPost = Schemas['CreatePost']

export type {
  BoyaAttendanceMethod,
  BoyaAttendanceStage,
  BoyaAttendanceTag,
  BoyaCourse,
  BoyaDefaultSignType,
  BoyaMaterial,
  BoyaMaterialInput,
  BoyaQrAttachment,
}

export const squareChannels: readonly CommunityChannel[] = ['course', 'resource', 'campus', 'market', 'team']
export const attendanceMethods: readonly BoyaAttendanceMethod[] = ['self', 'qr', 'signature', 'roll_call']
export const attendanceStages: readonly BoyaAttendanceStage[] = ['check_in', 'check_out']

let pendingFeedChannel: CommunityChannel | null = null

export function setPendingFeedChannel(channel: CommunityChannel): void {
  pendingFeedChannel = channel
}

export function consumePendingFeedChannel(): CommunityChannel | null {
  const value = pendingFeedChannel
  pendingFeedChannel = null
  return value
}

/** Capability keys matching `stuhelper-community/module.yaml`. */
export const communityCapabilities = {
  postsRead: 'community.posts.read',
  postsWrite: 'community.posts.write',
  chatRead: 'community.chat.read',
  chatWrite: 'community.chat.write',
} as const

export function isCommunityFeedEnabled(capabilities: CapabilitiesStore): boolean {
  return capabilities.state.status === 'ready' && capabilities.has(communityCapabilities.postsRead)
}

export function isCommunityWriteEnabled(capabilities: CapabilitiesStore): boolean {
  return capabilities.state.status === 'ready' && capabilities.has(communityCapabilities.postsWrite)
}

export function isCommunityChatEnabled(capabilities: CapabilitiesStore): boolean {
  return capabilities.state.status === 'ready' && capabilities.has(communityCapabilities.chatRead)
}

/** Create a school-scoped CommunityClient backed by the shared runtime HttpClient. */
export function createCommunityClient(rt: Runtime): CommunityClient | null {
  const schoolId = rt.getSchoolId()
  if (!schoolId) return null
  return new CommunityClient(rt.http, schoolId)
}

export function normalizeAttendanceStages(stages: readonly BoyaAttendanceStage[] | undefined): BoyaAttendanceStage[] {
  if (!stages?.length) return []
  const set = new Set(stages)
  return attendanceStages.filter((stage) => set.has(stage))
}

export function formatAttendanceTag(tag: BoyaAttendanceTag, t: Messages): string {
  const att = t.community.attendance
  const methodLabel = att.methods[tag.method]
  const stages = normalizeAttendanceStages(tag.stages)
  let stageLabel = ''
  if (stages.length === 2) stageLabel = att.stageBoth
  else if (stages[0] === 'check_in') stageLabel = att.stageIn
  else if (stages[0] === 'check_out') stageLabel = att.stageOut
  const locLabel = tag.method === 'qr' && typeof tag.has_location === 'boolean'
    ? (tag.has_location ? att.locYes : att.locNo)
    : ''
  return `${methodLabel}${stageLabel}${locLabel}`
}

export function formatAttendanceSummary(tags: readonly BoyaAttendanceTag[] | undefined, t: Messages): string {
  if (!tags?.length) return t.community.attendance.none
  return tags.map((tag) => formatAttendanceTag(tag, t)).join('+')
}

export interface CourseAttendanceDisplay {
  mode: 'mutual_aid' | 'default' | 'none'
  summary: string
}

export function formatCourseAttendance(
  course: { attendance_tags?: readonly BoyaAttendanceTag[]; default_sign_type?: BoyaDefaultSignType },
  t: Messages,
): CourseAttendanceDisplay {
  if (course.attendance_tags?.length) {
    return {
      mode: 'mutual_aid',
      summary: formatAttendanceSummary(course.attendance_tags, t),
    }
  }
  if (course.default_sign_type === 'regular' || course.default_sign_type === 'self') {
    return {
      mode: 'default',
      summary: t.community.attendance.defaultSign[course.default_sign_type],
    }
  }
  return {
    mode: 'none',
    summary: t.community.attendance.none,
  }
}

export interface AttendanceRecordLike {
  id?: string
  created_at?: string
  state?: string
  attendance_tags?: readonly BoyaAttendanceTag[]
}

export function aggregateAttendanceTags(records: readonly AttendanceRecordLike[]): BoyaAttendanceTag[] {
  const ordered = records
    .filter((item) => !item.state || item.state === 'published')
    .slice()
    .sort((a, b) => {
      const cmp = (a.created_at ?? '').localeCompare(b.created_at ?? '')
      return cmp !== 0 ? cmp : (a.id ?? '').localeCompare(b.id ?? '')
    })

  const groups = new Map<string, { method: BoyaAttendanceMethod; hasLocation?: boolean; stageSet: Set<BoyaAttendanceStage> }>()
  for (const item of ordered) {
    for (const tag of item.attendance_tags ?? []) {
      const hasLocation = tag.method === 'qr' && typeof tag.has_location === 'boolean' ? tag.has_location : undefined
      const key = `${tag.method}:${hasLocation === undefined ? 'nil' : String(hasLocation)}`
      let entry = groups.get(key)
      if (!entry) {
        entry = { method: tag.method, ...(hasLocation !== undefined ? { hasLocation } : {}), stageSet: new Set() }
        groups.set(key, entry)
      }
      for (const stage of normalizeAttendanceStages(tag.stages)) {
        entry.stageSet.add(stage)
      }
    }
  }

  return Array.from(groups.values()).map((entry) => ({
    method: entry.method,
    stages: attendanceStages.filter((stage) => entry.stageSet.has(stage)),
    ...(entry.hasLocation !== undefined ? { has_location: entry.hasLocation } : {}),
  }))
}

export function sanitizeQrPayload(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return null
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return null
  }
  const lower = trimmed.toLowerCase()
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return null
  }
  return trimmed
}

export function formatShortDateTime(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}
