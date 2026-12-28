import { useEffect, type RefObject } from 'react';

/**
 * Keyboard and dismissal for a button-anchored `role="menu"`: arrows wrap through
 * the enabled items, Home/End jump, Escape and a press outside close it. Closing
 * this way hands focus back to the button; picking an item is up to the caller.
 */
export function useMenuKeyboard({
  open,
  buttonRef,
  menuRef,
  onClose,
}: {
  open: boolean;
  buttonRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  /** Must be stable (state setter or useCallback). */
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const close = () => {
      onClose();
      buttonRef.current?.focus();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { close(); return; }
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const focusAt = (index: number) => items[(index + items.length) % items.length].focus();
      if (event.key === 'ArrowDown') { event.preventDefault(); focusAt(current + 1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); focusAt(current < 0 ? -1 : current - 1); }
      else if (event.key === 'Home') { event.preventDefault(); focusAt(0); }
      else if (event.key === 'End') { event.preventDefault(); focusAt(items.length - 1); }
    };
    const onMouseDown = (event: MouseEvent) => {
      if (
        !menuRef.current?.contains(event.target as Node)
        && !buttonRef.current?.contains(event.target as Node)
      ) close();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, buttonRef, menuRef, onClose]);
}
