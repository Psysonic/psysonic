import type { MouseEvent } from 'react';
import { open } from '@tauri-apps/plugin-shell';
import { toWebUrl } from '@/lib/util/webUrl';

/**
 * Click / middle-click handler for a container that renders `sanitizeHtml`
 * output. A link inside it never navigates the app window: the default action
 * is always cancelled, and only a link `toWebUrl` accepts opens, in the system
 * browser.
 */
export function handleSanitizedHtmlLinkClick(event: MouseEvent<HTMLElement>): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a');
  if (!anchor || !event.currentTarget.contains(anchor)) return;
  event.preventDefault();
  if (event.type === 'auxclick' && event.button !== 1) return;
  const url = toWebUrl(anchor.getAttribute('href'));
  if (url) void open(url).catch(() => {});
}

/** Spread onto the element that receives `dangerouslySetInnerHTML={{ __html: sanitizeHtml(…) }}`. */
export const sanitizedHtmlLinkProps = {
  onClick: handleSanitizedHtmlLinkClick,
  onAuxClick: handleSanitizedHtmlLinkClick,
} as const;
