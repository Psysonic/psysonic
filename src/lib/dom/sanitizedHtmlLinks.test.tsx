import { open } from '@tauri-apps/plugin-shell';
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { sanitizedHtmlLinkProps } from '@/lib/dom/sanitizedHtmlLinks';

function renderHtml(html: string) {
  return render(<div data-testid="bio" dangerouslySetInnerHTML={{ __html: html }} {...sanitizedHtmlLinkProps} />);
}

describe('sanitizedHtmlLinkProps', () => {
  it('opens a web link in the system browser and keeps the app window in place', () => {
    const view = renderHtml('Read <a href="https://www.example.org/music/Band">more</a>');
    const link = view.getByText('more');

    const notCancelled = fireEvent.click(link);

    expect(notCancelled).toBe(false);
    expect(open).toHaveBeenCalledWith('https://www.example.org/music/Band');
  });

  it('cancels a link with a non-web scheme without opening anything', () => {
    // Raw (unsanitised) markup on purpose: the handler must hold even if a bad href gets through.
    const view = renderHtml('<a href="javascript:alert(1)">bad</a>');

    const notCancelled = fireEvent.click(view.getByText('bad'));

    expect(notCancelled).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('handles a middle click the same way and ignores other aux buttons', () => {
    const view = renderHtml('<a href="https://example.org/x"><b>bold link</b></a>');
    const inner = view.getByText('bold link');

    expect(fireEvent(inner, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }))).toBe(false);
    expect(open).not.toHaveBeenCalled();

    expect(fireEvent(inner, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    expect(open).toHaveBeenCalledWith('https://example.org/x');
  });

  it('leaves clicks outside links alone', () => {
    const view = renderHtml('<p>plain text</p>');

    const notCancelled = fireEvent.click(view.getByText('plain text'));

    expect(notCancelled).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it('does not throw when opening fails', async () => {
    vi.mocked(open).mockRejectedValueOnce(new Error('blocked'));
    const view = renderHtml('<a href="https://example.org/">x</a>');

    expect(() => fireEvent.click(view.getByText('x'))).not.toThrow();
    await Promise.resolve();
  });
});
