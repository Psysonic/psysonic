import { describe, expect, it, vi } from 'vitest';
import { beginOfflineTrackTransfer, runOfflineServerMaintenance } from './offlineOperationCoordinator';
import { showCardsThenReconcile } from './offlineLibraryRefresh';

describe('showCardsThenReconcile', () => {
  it('shows indexed cards while an active transfer blocks maintenance, then shows the disk snapshot', async () => {
    const finish = await beginOfflineTrackTransfer('refresh.test', 'track-1');
    const read = vi.fn().mockResolvedValueOnce(['indexed']).mockResolvedValueOnce(['reconciled']);
    const reconcile = vi.fn(async () => {});
    const show = vi.fn();
    const refresh = showCardsThenReconcile(
      read, () => runOfflineServerMaintenance('refresh.test', reconcile), show, () => true,
    );
    try {
      await Promise.resolve();
      expect(show).toHaveBeenCalledExactlyOnceWith(['indexed']);
      expect(reconcile).not.toHaveBeenCalled();
    } finally {
      finish();
      await refresh;
    }
    expect(show).toHaveBeenLastCalledWith(['reconciled']);
  });

  it('keeps the first cards if reconciliation fails', async () => {
    const read = vi.fn(async () => ['indexed']);
    const show = vi.fn();
    await showCardsThenReconcile(read, async () => { throw new Error('disk error'); }, show, () => true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledExactlyOnceWith(['indexed']);
  });

  it('still reconciles and retries if the initial indexed read fails', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('stale index')).mockResolvedValueOnce(['repaired']);
    const reconcile = vi.fn(async () => {});
    const show = vi.fn();
    await showCardsThenReconcile(read, reconcile, show, () => true);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledExactlyOnceWith(['repaired']);
  });

  it('ignores a second read superseded while it was in flight', async () => {
    let current = true;
    const read = vi.fn().mockResolvedValueOnce(['indexed']).mockImplementationOnce(async () => {
      current = false;
      return ['stale'];
    });
    const show = vi.fn();
    await showCardsThenReconcile(read, async () => {}, show, () => current);
    expect(read).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledExactlyOnceWith(['indexed']);
  });
});
