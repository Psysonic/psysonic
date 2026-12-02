import { open } from '@tauri-apps/plugin-shell';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAllStores } from '@/test/helpers/storeReset';
import { HUB_INSTALL_GUIDE_URL, HubSettings } from './HubSettings';

describe('HubSettings', () => {
  beforeEach(() => {
    resetAllStores();
    vi.mocked(open).mockClear();
  });

  it('says the hub is installed separately and opens its installation guide, even while it is off', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(<HubSettings />);

    expect(view.getByText(/separate Docker container/)).toBeInTheDocument();
    await user.click(view.getByRole('button', { name: /Installation guide/ }));

    expect(open).toHaveBeenCalledWith(HUB_INSTALL_GUIDE_URL);
    expect(HUB_INSTALL_GUIDE_URL).toBe('https://github.com/Psysonic/psysonic-hub#quick-start');
  });
});
