import type { CapabilitiesStore } from '@stuhelper/sdk/capabilities'

/**
 * Capability keys matching `stuhelper-community/module.yaml`.
 * Mini Program currently has no active community API client wired, so community
 * surfaces render a clear disabled notice with zero local mock data.
 */
export const communityCapabilities = {
  postsRead: 'community.posts.read',
  postsWrite: 'community.posts.write',
  chatRead: 'community.chat.read',
  chatWrite: 'community.chat.write',
} as const

export function isCommunityFeedEnabled(capabilities: CapabilitiesStore): boolean {
  return capabilities.state.status === 'ready' && capabilities.has(communityCapabilities.postsRead)
}

export function isCommunityChatEnabled(capabilities: CapabilitiesStore): boolean {
  return capabilities.state.status === 'ready' && capabilities.has(communityCapabilities.chatRead)
}
