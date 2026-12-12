import type { ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { openPersonalTarget, personalList } from '../../../services/personal-list'

Page({
  ...personalList<ReviewView>({
    capability: feature.reviews,
    title: t => t.academic.myReviews,
    read: (rt, after, signal) => rt.fetchScoped(
      queryKeys.reviews.mine(rt.scope(), { after, sort: 'newest' }),
      request => rt.academic.myEntries({ after: after || undefined, sort: 'newest' }, request),
      staleTimes.feed, signal,
    ),
  }),
  onOpenTarget: openPersonalTarget,
})
