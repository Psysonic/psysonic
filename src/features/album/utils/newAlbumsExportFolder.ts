import { downloadDir } from '@tauri-apps/api/path';
import { commands } from '@/generated/bindings';
import { useAuthStore } from '@/store/authStore';

/** Where the export writes: the download folder from Settings, else the OS download folder. */
export async function resolveNewAlbumsExportFolder(): Promise<string> {
  const { downloadFolder } = useAuthStore.getState();
  return downloadFolder || await downloadDir();
}

/**
 * Saves one export page as a new PNG in `folder` and returns the written path.
 * Goes through Rust because the WebView has no file-system scope in the
 * download folder; an existing file is never replaced (Rust adds ` (n)`).
 */
export async function writeNewAlbumsExportPng(folder: string, fileName: string, png: Uint8Array): Promise<string> {
  const res = await commands.writeExportPng(folder, fileName, Array.from(png));
  if (res.status === 'error') throw new Error(res.error);
  return res.data;
}

/** Opens the folder in the OS file manager (Rust side; the shell plugin only allows https URLs). */
export async function openNewAlbumsExportFolder(folder: string): Promise<void> {
  const res = await commands.openFolder(folder);
  if (res.status === 'error') throw new Error(res.error);
}
