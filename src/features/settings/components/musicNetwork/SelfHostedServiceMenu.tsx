import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import type { SelfHostedChoice } from '@/music-network';
import { renderPresetIcon } from '@/music-network/ui';
import { useMenuKeyboard } from '@/ui/useMenuKeyboard';

const GAP = 6;
const EDGE = 8;

/**
 * Button and dropdown that pick a self-hosted service. Named services come first,
 * the generic "any compatible server" entries follow below a divider.
 */
export function SelfHostedServiceMenu({
  buttonRef,
  selfHosted,
  generic,
  selected,
  disabled,
  onSelect,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  selfHosted: SelfHostedChoice[];
  generic: SelfHostedChoice[];
  selected: SelfHostedChoice | null;
  disabled: boolean;
  onSelect: (choice: SelfHostedChoice) => void;
}) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useMenuKeyboard({ open, buttonRef, menuRef, onClose: close });

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = buttonRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      const anchor = button.getBoundingClientRect();
      const { width, height } = menu.getBoundingClientRect();
      const below = window.innerHeight - anchor.bottom - GAP - EDGE;
      const above = anchor.top - GAP - EDGE;
      const top = height > below && above > below ? anchor.top - GAP - height : anchor.bottom + GAP;
      menu.style.left = `${Math.max(EDGE, Math.min(anchor.right - width, window.innerWidth - width - EDGE))}px`;
      menu.style.top = `${Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE))}px`;
    };
    place();
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, buttonRef]);

  const nameOf = ({ preset: { manifest } }: SelfHostedChoice) =>
    manifest.displayNameKey ? t(manifest.displayNameKey) : manifest.displayName;

  const renderItem = (choice: SelfHostedChoice) => (
    <button
      key={choice.preset.manifest.presetId}
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="context-menu-item service-menu__item"
      onClick={() => {
        setOpen(false);
        onSelect(choice);
      }}
    >
      <span className="service-menu__icon" aria-hidden="true">
        {renderPresetIcon(choice.preset.manifest.icon, 16)}
      </span>
      {nameOf(choice)}
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-ghost service-menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(value => !value)}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' || open) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {selected && (
          <span className="service-menu__icon" aria-hidden="true">
            {renderPresetIcon(selected.preset.manifest.icon, 14)}
          </span>
        )}
        <span className="service-menu__label">{selected ? nameOf(selected) : t('musicNetwork.chooseService')}</span>
        <ChevronDown size={14} aria-hidden="true" className={`custom-select-chevron ${open ? 'open' : ''}`} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          className="context-menu service-menu"
          role="menu"
          aria-label={t('musicNetwork.chooseService')}
          onKeyDown={event => {
            // The menu sits at the end of the document, so Tab would leave the
            // page's order; go back to the button and let Tab continue from there.
            if (event.key !== 'Tab') return;
            buttonRef.current?.focus();
            setOpen(false);
          }}
        >
          {selfHosted.map(renderItem)}
          {selfHosted.length > 0 && generic.length > 0 && <div className="context-menu-divider" role="separator" />}
          {generic.map(renderItem)}
        </div>,
        document.body,
      )}
    </>
  );
}
