import { act, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { commands } from '@/generated/bindings';
import { WindowVisibilityProvider } from '@/lib/hooks/useWindowVisibility';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { NvidiaWaylandRendererNotice } from './NvidiaWaylandRendererNotice';

vi.mock('@/lib/util/platform', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/util/platform')>()),
  IS_LINUX: true,
}));

it('waits for the window to be shown, then shows one trial dialog and leaves expiry to the native timer', async () => {
  const begin = vi.spyOn(commands, 'beginNvidiaWaylandRendererConfirmation').mockResolvedValue({
    status: 'ok',
    data: {
      available: true, active: true, enabled: true, confirmationRequired: true,
      recovered: false, trialRemainingMs: 15_000,
    },
  });
  const reject = vi.spyOn(commands, 'rejectNvidiaWaylandRendererTrial');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  try {
    renderWithProviders(
      <StrictMode><WindowVisibilityProvider><NvidiaWaylandRendererNotice /></WindowVisibilityProvider></StrictMode>,
    );
    await act(async () => {});
    expect(begin).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(begin).toHaveBeenCalledTimes(1);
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
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
