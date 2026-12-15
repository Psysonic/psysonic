import { act, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { commands } from '@/generated/bindings';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { NvidiaWaylandRendererNotice } from './NvidiaWaylandRendererNotice';

vi.mock('@/lib/util/platform', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/util/platform')>()),
  IS_LINUX: true,
}));

it('shows one trial dialog and leaves expired-trial restart to the native timer', async () => {
  vi.spyOn(commands, 'beginNvidiaWaylandRendererConfirmation').mockResolvedValue({
    status: 'ok',
    data: {
      available: true, active: true, enabled: true, confirmationRequired: true,
      recovered: false, trialRemainingMs: 15_000,
    },
  });
  const reject = vi.spyOn(commands, 'rejectNvidiaWaylandRendererTrial');
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  try {
    renderWithProviders(<StrictMode><NvidiaWaylandRendererNotice /></StrictMode>);
    await act(async () => {});
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('timer')).toHaveTextContent('Restarting in 15s…');
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole('timer')).toHaveTextContent('Restarting in 14s…');
    await act(async () => vi.advanceTimersByTimeAsync(14_000));
    expect(screen.getByRole('timer')).toHaveTextContent('Restarting…');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(reject).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
