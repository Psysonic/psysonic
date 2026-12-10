import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock, onInvoke } from '@/test/mocks/tauri';
import { useAuthStore } from '@/store/authStore';
import {
  openNewAlbumsExportFolder,
  resolveNewAlbumsExportFolder,
  writeNewAlbumsExportPng,
} from './newAlbumsExportFolder';

vi.mock('@tauri-apps/api/path', () => ({ downloadDir: vi.fn(async () => '/home/user/Downloads') }));

describe('resolveNewAlbumsExportFolder', () => {
  beforeEach(() => {
    useAuthStore.setState({ downloadFolder: '' });
  });

  it('uses the download folder from Settings when one is set', async () => {
    useAuthStore.setState({ downloadFolder: '/media/user/exports' });
    await expect(resolveNewAlbumsExportFolder()).resolves.toBe('/media/user/exports');
  });

  it('falls back to the OS download folder', async () => {
    await expect(resolveNewAlbumsExportFolder()).resolves.toBe('/home/user/Downloads');
  });
});

describe('writeNewAlbumsExportPng', () => {
  it('hands folder, name and bytes to the Rust writer and returns the written path', async () => {
    onInvoke('write_export_png', () => '/home/user/Downloads/psysonic-new-albums-2026-01-01.png');

    const path = await writeNewAlbumsExportPng(
      '/home/user/Downloads',
      'psysonic-new-albums-2026-01-01.png',
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );

    expect(path).toBe('/home/user/Downloads/psysonic-new-albums-2026-01-01.png');
    expect(invokeMock).toHaveBeenCalledWith('write_export_png', {
      folder: '/home/user/Downloads',
      fileName: 'psysonic-new-albums-2026-01-01.png',
      bytes: [0x89, 0x50, 0x4e, 0x47],
    });
  });

  it('throws when Rust refuses the target', async () => {
    onInvoke('write_export_png', () => {
      throw 'PATH_NOT_A_DIRECTORY';
    });

    await expect(
      writeNewAlbumsExportPng('/missing', 'x.png', new Uint8Array([0x89])),
    ).rejects.toThrow('PATH_NOT_A_DIRECTORY');
  });
});

describe('openNewAlbumsExportFolder', () => {
  it('opens the folder through Rust', async () => {
    onInvoke('open_folder', () => null);
    await openNewAlbumsExportFolder('/home/user/Downloads');
    expect(invokeMock).toHaveBeenCalledWith('open_folder', { path: '/home/user/Downloads' });
  });

  it('throws when Rust refuses the folder', async () => {
    onInvoke('open_folder', () => {
      throw 'PATH_NOT_A_DIRECTORY';
    });
    await expect(openNewAlbumsExportFolder('/home/user/setup.exe')).rejects.toThrow('PATH_NOT_A_DIRECTORY');
  });
});
