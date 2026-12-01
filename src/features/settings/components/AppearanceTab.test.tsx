import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

const navigate = vi.fn();

vi.mock('react-router', async importActual => {
  const actual = await importActual<typeof import('react-router')>();
  return { ...actual, useNavigate: () => navigate };
});

import { AppearanceTab } from './AppearanceTab';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAllStores } from '@/test/helpers/storeReset';
import { onInvoke } from '@/test/mocks/tauri';
import { useThemeStore } from '@/store/themeStore';
import { useAuthStore } from '@/store/authStore';

beforeEach(() => {
  resetAllStores();
  navigate.mockClear();
  onInvoke('is_tiling_wm', () => false);
});

describe('AppearanceTab', () => {
  /**
   * People look for the fullscreen artist photo beside the style picker, so the
   * per-surface backdrop switch from Integrations is repeated there. It must
   * drive the same setting, or the two tabs would disagree.
   */
  it('turns the fullscreen artist photo off and on from the style section', () => {
    const { getByRole, queryByText } = renderWithProviders(<AppearanceTab />);
    const toggle = getByRole('checkbox', { name: /Artist photo in the background/ });
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);

    expect(useThemeStore.getState().backdrops.fullscreenPlayer.enabled).toBe(false);
    // The other surfaces keep their own switch.
    expect(useThemeStore.getState().backdrops.mainstageHero.enabled).toBe(true);
    // Sources only matter while the photo is on.
    expect(queryByText('Open Backgrounds')).toBeNull();

    fireEvent.click(toggle);

    expect(useThemeStore.getState().backdrops.fullscreenPlayer.enabled).toBe(true);
  });

  it('offers Minimal Enhanced as its own fullscreen style next to Minimal', () => {
    const { getByRole } = renderWithProviders(<AppearanceTab />);

    fireEvent.click(getByRole('radio', { name: 'Minimal Enhanced' }));

    expect(useAuthStore.getState().fullscreenPlayerStyle).toBe('minimalEnhanced');
  });

  /**
   * The source order stays on the Integrations tab, so this button has to land
   * on that section rather than on the top of the tab.
   */
  it('sends the reader to the backdrop section on the integrations tab', () => {
    const { getByText } = renderWithProviders(<AppearanceTab />);

    fireEvent.click(getByText('Open Backgrounds'));

    expect(navigate).toHaveBeenCalledWith('/settings', {
      state: { tab: 'integrations', focus: 'Backgrounds' },
    });
  });
});
