import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getMiniPlayerAnchor, setMiniPlayerAnchor } from '@/lib/api/miniPlayer';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { MiniPlayerPositionSetting } from './MiniPlayerPositionSetting';

vi.mock('@/lib/api/miniPlayer', () => ({
  getMiniPlayerAnchor: vi.fn(),
  setMiniPlayerAnchor: vi.fn(),
}));

describe('MiniPlayerPositionSetting', () => {
  beforeEach(() => {
    vi.mocked(getMiniPlayerAnchor).mockReset().mockResolvedValue('top-left');
    vi.mocked(setMiniPlayerAnchor).mockReset().mockResolvedValue();
  });

  async function pick(label: RegExp) {
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.click(screen.getByRole('option', { name: label }));
  }

  it('shows the saved position and applies the one picked', async () => {
    renderWithProviders(<MiniPlayerPositionSetting />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent(/top left/i));
    await pick(/bottom centre/i);
    expect(setMiniPlayerAnchor).toHaveBeenCalledWith({ anchor: 'bottom-center' });
    expect(screen.getByRole('combobox')).toHaveTextContent(/bottom centre/i);
  });

  it('goes back to the previous position when saving fails', async () => {
    vi.mocked(setMiniPlayerAnchor).mockRejectedValue(new Error('disk'));
    renderWithProviders(<MiniPlayerPositionSetting />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent(/top left/i));
    await pick(/top right/i);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent(/top left/i));
  });
});
