import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiForServer, attempt } = vi.hoisted(() => ({
  apiForServer: vi.fn(),
  attempt: vi.fn(() => true),
}));

vi.mock('@/lib/api/subsonicClient', () => ({ api: vi.fn(), apiForServer }));
vi.mock('@/lib/network/subsonicNetworkGuard', () => ({ shouldAttemptSubsonicForServer: attempt }));
vi.mock('@/lib/library/patchOnUse', () => ({
  patchLibraryTrackOnUse: vi.fn(),
  libraryPatchReachesIndex: () => false,
}));

import { SubsonicApiError } from '@/lib/api/subsonicApiError';
import { checkPlayCounted, scrobbleSong, submitPlay } from '@/lib/api/subsonicScrobble';

const TIME = 1_700_000_000_400;

beforeEach(() => {
  apiForServer.mockReset();
  attempt.mockReturnValue(true);
});

describe('submitPlay', () => {
  it.each([
    ['uncertain', new Error('timeout of 15000ms exceeded')],
    ['undelivered', new SubsonicApiError('wrong password', 40)],
    ['undelivered', new SubsonicApiError('not authorized', 50)],
    ['gone', new SubsonicApiError('not found', 70)],
    ['refused', new SubsonicApiError('generic', 0)],
    ['refused', new SubsonicApiError('no code')],
  ])('reads %s from %s', async (expected, error) => {
    apiForServer.mockRejectedValue(error);
    expect(await submitPlay('a', 't1', TIME)).toBe(expected);
  });

  it('is undelivered when the call is never made', async () => {
    attempt.mockReturnValue(false);
    expect(await submitPlay('a', 't1', TIME)).toBe('undelivered');
    expect(apiForServer).not.toHaveBeenCalled();
  });
});

describe('checkPlayCounted', () => {
  it.each([
    ['counted', { playCount: 3, played: new Date(TIME).toISOString() }],
    // Stored without fractions of a second.
    ['counted', { playCount: 3, played: new Date(Math.floor(TIME / 1000) * 1000).toISOString() }],
    ['counted', { playCount: 3, played: new Date(TIME + 60_000).toISOString() }],
    ['missing', { playCount: 3, played: new Date(TIME - 60_000).toISOString() }],
    ['missing', {}],
    // A count without a date settles nothing, and a double is the worse error.
    ['counted', { playCount: 3 }],
  ])('is %s for %o', async (expected, song) => {
    apiForServer.mockResolvedValue({ song });
    expect(await checkPlayCounted('a', 't1', TIME)).toBe(expected);
  });

  it('is unknown when the server does not answer', async () => {
    apiForServer.mockRejectedValue(new Error('Network Error'));
    expect(await checkPlayCounted('a', 't1', TIME)).toBe('unknown');
  });

  it('is gone when the track no longer exists', async () => {
    apiForServer.mockRejectedValue(new SubsonicApiError('not found', 70));
    expect(await checkPlayCounted('a', 't1', TIME)).toBe('gone');
  });
});

describe('scrobbleSong', () => {
  it('reports what became of the play', async () => {
    const onSubmitted = vi.fn();
    apiForServer.mockResolvedValue({});
    await scrobbleSong('t1', TIME, 'a', onSubmitted);
    apiForServer.mockRejectedValue(new Error('timeout'));
    await scrobbleSong('t1', TIME, 'a', onSubmitted);
    attempt.mockReturnValue(false);
    await scrobbleSong('t1', TIME, 'a', onSubmitted);
    expect(onSubmitted.mock.calls).toEqual([['delivered'], ['uncertain'], ['undelivered']]);
  });
});
