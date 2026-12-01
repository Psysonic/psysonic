import { beforeEach, describe, expect, it } from 'vitest';

import { usePlayerStore } from '@/features/playback';
import { resetAllStores } from '@/test/helpers/storeReset';
import { isAppliedQueue, markQueueApplied } from './hubQueueSync';

describe('hub queue sync: queues applied from the server', () => {
  beforeEach(() => {
    resetAllStores();
  });

  it('knows the queue it applied, and takes a later queue for an edit', () => {
    usePlayerStore.setState({ queueItems: [{ serverId: 'srv', trackId: 'a' }] });
    markQueueApplied();
    expect(isAppliedQueue(usePlayerStore.getState().queueItems)).toBe(true);

    usePlayerStore.setState({ queueItems: [{ serverId: 'srv', trackId: 'a' }, { serverId: 'srv', trackId: 'b' }] });
    expect(isAppliedQueue(usePlayerStore.getState().queueItems)).toBe(false);
  });
});
