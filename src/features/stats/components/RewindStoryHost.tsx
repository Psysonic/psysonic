import { useEffect, useState } from 'react';
import { useYearRecapData } from '@/features/stats/hooks/useYearRecapData';
import YearRecapStory from '@/features/stats/components/YearRecapStory';
import { rewindYear, useRewindStoryStore, useRewindVisible } from '@/features/stats/store/rewindStore';
import { showToast } from '@/lib/dom/toast';
import { useTranslation } from 'react-i18next';

/** App-wide host for the Rewind story opened from the announcement or the sidebar reminder. */
export default function RewindStoryHost() {
  const { t } = useTranslation();
  const openYear = useRewindStoryStore(s => s.openYear);
  const close = useRewindStoryStore(s => s.close);
  const [requestId, setRequestId] = useState(0);
  const visible = useRewindVisible();
  const year = openYear ?? rewindYear();
  const recap = useYearRecapData(year, requestId);

  useEffect(() => {
    // React Compiler set-state-in-effect rule: each open request bumps the load gate once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (openYear !== null) setRequestId(id => id + 1);
  }, [openYear]);

  useEffect(() => {
    if (openYear !== null && recap.error) {
      showToast(t('statistics.rewindAnnounceLoadFailed'), 3200, 'error');
      close();
    }
  }, [openYear, recap.error, close, t]);

  if (!visible || openYear === null || !recap.data) return null;
  return <YearRecapStory data={recap.data} onClose={close} />;
}
