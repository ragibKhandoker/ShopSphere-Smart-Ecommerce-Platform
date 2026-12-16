import { useCallback, useEffect, useRef, useState } from 'react';
import { campaignApi } from '../api/campaignApi.ts';
import type { PublicCampaign } from '../types/campaign.ts';
import { syncServerClock } from '../utils/serverClock.ts';

interface Overview {
  active: PublicCampaign[];
  upcoming: PublicCampaign[];
}

/** The active and upcoming campaigns. `reload` after a countdown reaches zero. */
export default function useCampaignOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const call = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++call.current;
    try {
      const res = await campaignApi.overview();
      if (mine !== call.current) return;
      syncServerClock(res.serverTime);
      setData({ active: res.active, upcoming: res.upcoming });
      setError('');
    } catch (err) {
      if (mine === call.current) setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload };
}
