import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { ConnectProviderForm } from './ConnectProviderForm';

function setup() {
  const onConnect = vi.fn(async () => {});
  renderWithProviders(<ConnectProviderForm connectedPresetIds={[]} onConnect={onConnect} />);
  return { onConnect, user: userEvent.setup(), trigger: screen.getByRole('button', { name: 'Choose service' }) };
}

/** The connect button of the open self-hosted form (it comes after the cards'). */
const submitButton = () => screen.getAllByRole('button', { name: 'Connect' }).slice(-1)[0];

describe('ConnectProviderForm', () => {
  it('leaves the connect buttons outlined', () => {
    setup();
    // `.btn-ghost` carries its own outline; `btn-ghost--flat` removes it and is
    // meant for icons repeated per list row or a close cross on a framed
    // surface. A connect action is neither, so it must not opt out.
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).not.toHaveClass('btn-ghost--flat');
    }
  });

  it('lists the self-hosted services in the menu instead of as cards', async () => {
    const { user, trigger } = setup();
    expect(screen.queryByText('Koito')).not.toBeInTheDocument();

    await user.click(trigger);
    const names = within(screen.getByRole('menu')).getAllByRole('menuitem').map(i => i.textContent);
    expect(names).toEqual(expect.arrayContaining(['Earlog', 'Koito', 'Maloja']));
    expect(names.slice(-2)).toEqual(['Custom GNU FM', 'Other ListenBrainz server']);
  });

  it('works by keyboard: open, move, pick, land in the first field, cancel back to the button', async () => {
    const { user, trigger } = setup();
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Earlog' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Other ListenBrainz server' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByRole('button', { name: 'Koito' })).toBe(trigger);
    expect(screen.getByLabelText('Server URL')).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Server URL')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it.each([
    ['Maloja (default)', 'maloja_native'],
    ['ListenBrainz', 'maloja_listenbrainz'],
    ['Audioscrobbler', 'maloja_compat'],
  ])('connects Maloja over the chosen interface: %s', async (option, presetId) => {
    const { user, trigger, onConnect } = setup();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Maloja' }));
    await user.type(screen.getByLabelText('Server URL'), 'https://maloja.example.com');
    await user.type(screen.getByLabelText('API key'), 'test-key');
    await user.click(screen.getByRole('combobox', { name: 'Interface' }));
    await user.click(screen.getByRole('option', { name: option }));
    await user.click(submitButton());
    // What was typed before switching the interface is still there.
    expect(onConnect).toHaveBeenCalledWith(presetId, { baseUrl: 'https://maloja.example.com', token: 'test-key' });
  });

  it('starts with empty fields when another service is picked', async () => {
    const { user, trigger } = setup();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Koito' }));
    await user.type(screen.getByLabelText('API key'), 'koito-key');
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Maloja' }));
    expect(screen.getByLabelText('API key')).toHaveValue('');
  });
});
