import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { commands, type NvidiaWaylandRendererStatus } from '@/generated/bindings';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { NvidiaWaylandRendererSetting } from './NvidiaWaylandRendererSetting';

const compatible: NvidiaWaylandRendererStatus = {
  available: true, active: false, enabled: false, confirmationRequired: false, recovered: false, trialRemainingMs: null,
};

describe('NvidiaWaylandRendererSetting', () => {
  it('starts unchecked and requests a trial when enabled', async () => {
    vi.spyOn(commands, 'getNvidiaWaylandRenderer').mockResolvedValueOnce({ status: 'ok', data: compatible });
    const set = vi.spyOn(commands, 'setNvidiaWaylandRenderer').mockResolvedValueOnce({
      status: 'ok', data: { ...compatible, enabled: true },
    });
    renderWithProviders(<NvidiaWaylandRendererSetting />);

    const toggle = await screen.findByRole('checkbox', { name: /accelerated graphics/i });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('Alpha')).toBeVisible();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(set).toHaveBeenCalledWith(true);
    expect(screen.getByRole('status')).toHaveTextContent('fully quit Psysonic');
  });

  it('offers saving only during the trial, without confirming automatically', async () => {
    const active = { ...compatible, enabled: true, active: true };
    vi.spyOn(commands, 'getNvidiaWaylandRenderer').mockResolvedValueOnce({
      status: 'ok', data: { ...active, confirmationRequired: true },
    });
    const confirm = vi.spyOn(commands, 'confirmNvidiaWaylandRenderer').mockResolvedValueOnce({ status: 'ok', data: active });
    renderWithProviders(<NvidiaWaylandRendererSetting />);

    const save = await screen.findByRole('button', { name: 'Save' });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(save).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('counts down only on request, supports cancel, and sends one restart', async () => {
    vi.spyOn(commands, 'getNvidiaWaylandRenderer').mockResolvedValueOnce({
      status: 'ok', data: { ...compatible, enabled: true },
    });
    const restart = vi.spyOn(commands, 'restartNvidiaWaylandRenderer').mockResolvedValue({ status: 'ok', data: null });
    renderWithProviders(<NvidiaWaylandRendererSetting />);
    const start = await screen.findByRole('button', { name: 'Restart now' });
    expect(restart).not.toHaveBeenCalled();

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
    try {
      fireEvent.click(start);
      expect(screen.getByText('Restarting in 3s…')).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByText('Restarting in 2s…')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(restart).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Restart now' }));
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(screen.getByText('Restarting in 1s…')).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(restart).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
