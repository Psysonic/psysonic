import { waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAllStores } from '@/test/helpers/storeReset';
import { useHubStore } from './hubStore';
import { HubQuickConnect } from './HubQuickConnect';
import { HubSettings } from './HubSettings';
import { HubDevicePicker } from './HubDevicePicker';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetAllStores();
  useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'tok', status: 'connected' });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const steps = () => fetchMock.mock.calls.map(c => String(c[0]).split('/').pop());

describe('HubQuickConnect', () => {
  it('signs in a TV: code, question with its name, confirmation', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { name: 'Living room TV' }))
      .mockResolvedValueOnce(json(200, { ok: true, name: 'Living room TV' }));
    const user = userEvent.setup();
    const view = renderWithProviders(<HubQuickConnect />);

    const input = view.getByLabelText('Enter the code shown on the TV.');
    const next = view.getByRole('button', { name: 'Continue' });
    await user.type(input, '48291');
    expect(next).toBeDisabled();
    await user.type(input, '3');
    await user.click(next);

    const question = await view.findByText('Connect “Living room TV” to this hub?');
    expect(question).toHaveFocus();
    await user.click(view.getByRole('button', { name: 'Connect' }));

    const done = await view.findByText('Living room TV is connected.');
    expect(done).toHaveFocus();
    expect(steps()).toEqual(['check', 'approve']);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({ code: '482913' });
  });

  it('works with the keyboard alone and accepts the code as the TV shows it', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { name: 'TV' }));
    const user = userEvent.setup();
    const view = renderWithProviders(<HubQuickConnect />);

    await user.click(view.getByLabelText('Enter the code shown on the TV.'));
    await user.keyboard(' 482-913 {Enter}');
    expect(await view.findByText('Connect “TV” to this hub?')).toBeInTheDocument();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ code: '482913' });
  });

  it('says when the code is wrong and stays on the code', async () => {
    fetchMock.mockResolvedValueOnce(json(404, { error: 'invalid_code' }));
    const user = userEvent.setup();
    const view = renderWithProviders(<HubQuickConnect />);

    await user.type(view.getByLabelText('Enter the code shown on the TV.'), '482913{Enter}');
    expect(await view.findByRole('alert')).toHaveTextContent('This code is not valid');
    expect(view.getByLabelText('Enter the code shown on the TV.')).toHaveAttribute('aria-invalid', 'true');
  });

  it('says when the hub locked this address out', async () => {
    fetchMock.mockResolvedValueOnce(json(429, { error: 'too_many_failed_attempts' }));
    const user = userEvent.setup();
    const view = renderWithProviders(<HubQuickConnect />);

    await user.type(view.getByLabelText('Enter the code shown on the TV.'), '482913{Enter}');
    expect(await view.findByRole('alert')).toHaveTextContent('Too many wrong codes');
  });

  it('goes back to the code when the confirmation fails, and cancel starts over', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { name: 'TV' }))
      .mockResolvedValueOnce(json(404, { error: 'invalid_code' }))
      .mockResolvedValueOnce(json(200, { name: 'TV' }));
    const user = userEvent.setup();
    const view = renderWithProviders(<HubQuickConnect />);

    await user.type(view.getByLabelText('Enter the code shown on the TV.'), '482913{Enter}');
    await user.click(await view.findByRole('button', { name: 'Connect' }));
    expect(await view.findByRole('alert')).toHaveTextContent('This code is not valid');
    expect(view.getByLabelText('Enter the code shown on the TV.')).toHaveFocus();

    await user.clear(view.getByLabelText('Enter the code shown on the TV.'));
    await user.type(view.getByLabelText('Enter the code shown on the TV.'), '111222{Enter}');
    await user.click(await view.findByRole('button', { name: 'Cancel' }));
    expect(view.getByLabelText('Enter the code shown on the TV.')).toHaveValue('');
  });
});

describe('Sign in a TV: where it opens', () => {
  it('is the last row of the device list, opens there with the focus on the code, and closes again', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(<HubSettings />);
    const row = view.getByRole('button', { name: 'Sign in a TV' });
    await user.click(row);
    expect(view.getByLabelText('Enter the code shown on the TV.')).toHaveFocus();
    await user.click(view.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(view.getByRole('button', { name: 'Sign in a TV' })).toHaveFocus());
  });

  it('is not offered while the hub is not connected', () => {
    useHubStore.setState({ status: 'connecting' });
    const view = renderWithProviders(<HubSettings />);
    expect(view.queryByRole('button', { name: 'Sign in a TV' })).toBeNull();
  });

  it('opens from the Play on menu as a dialog that Escape closes', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(<HubDevicePicker />);
    await user.click(view.getByRole('button', { name: 'Play on a device' }));
    await user.click(view.getByRole('button', { name: 'Sign in a TV…' }));
    const dialog = view.getByRole('dialog', { name: 'Sign in a TV' });
    expect(dialog).toBeInTheDocument();
    expect(view.getByLabelText('Enter the code shown on the TV.')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(view.queryByRole('dialog')).toBeNull();
  });
});
