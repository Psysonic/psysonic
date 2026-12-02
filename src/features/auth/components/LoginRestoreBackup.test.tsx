import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { importAnyBackupFromPath, pickBackupImportPath } from '@/features/settings/utils/backup';
import { LoginRestoreBackup } from './LoginRestoreBackup';

vi.mock('@/features/settings/utils/backup', () => ({
  pickBackupImportPath: vi.fn(),
  importAnyBackupFromPath: vi.fn(),
}));

describe('LoginRestoreBackup', () => {
  beforeEach(() => {
    vi.mocked(pickBackupImportPath).mockResolvedValue('/tmp/backup.psyfull');
    vi.mocked(importAnyBackupFromPath).mockResolvedValue('full');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(pickBackupImportPath).mockReset();
    vi.mocked(importAnyBackupFromPath).mockReset();
  });

  it('imports the picked backup without asking when nothing is saved yet', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const user = userEvent.setup();
    const view = renderWithProviders(<LoginRestoreBackup hasExistingData={false} />);

    await user.click(view.getByRole('button', { name: 'Restore from backup' }));

    expect(confirm).not.toHaveBeenCalled();
    expect(importAnyBackupFromPath).toHaveBeenCalledWith('/tmp/backup.psyfull');
  });

  it('asks before replacing saved servers and stops when declined', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    const view = renderWithProviders(<LoginRestoreBackup hasExistingData />);

    await user.click(view.getByRole('button', { name: 'Restore from backup' }));

    expect(pickBackupImportPath).not.toHaveBeenCalled();
    expect(importAnyBackupFromPath).not.toHaveBeenCalled();
  });

  it('does nothing when the file picker is cancelled', async () => {
    vi.mocked(pickBackupImportPath).mockResolvedValue(null);
    const user = userEvent.setup();
    const view = renderWithProviders(<LoginRestoreBackup hasExistingData={false} />);

    await user.click(view.getByRole('button', { name: 'Restore from backup' }));

    expect(importAnyBackupFromPath).not.toHaveBeenCalled();
  });
});
