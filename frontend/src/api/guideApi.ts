// Progress in the "How It Works" guides, for signed-in users (docs/HOW_IT_WORKS.md).
import type { GuideProgressResponse, GuideType, UpdateGuideProgressRequest } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const guideApi = {
  progress: (guide: GuideType) => request<GuideProgressResponse>(`/guide/progress/${guide}`),
  save: (guide: GuideType, change: UpdateGuideProgressRequest) => send<GuideProgressResponse>('PATCH', `/guide/progress/${guide}`, change),
  reset: (guide: GuideType) => send<GuideProgressResponse>('POST', `/guide/progress/${guide}/reset`),
};
