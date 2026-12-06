import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAllStores } from '@/test/helpers/storeReset';
import i18n from '@/lib/i18n';
import { useHubStore, type HubDevice } from './hubStore';
import { hubSession } from './hubSession';
import { HubPlayOnList } from './HubPlayOnList';

// The test value of docs/PROTOCOL.md, "Rooms" (Psysonic/psysonic-hub): PC and TV share server A,
// the phone uses another server.
const A = 'r-5a80d5bd7179';
const B = 'r-0d955ec0cd18';
const pc: HubDevice = { id: 'pc', name: 'PC', kind: 'desktop', active: true, room: A, groupCapable: true };
const tv: HubDevice = { id: 'tv', name: 'TV', kind: 'tv', active: false, room: A };
const phone: HubDevice = { id: 'phone', name: 'Phone', kind: 'phone', active: true, room: B };

describe('HubPlayOnList', () => {
  beforeEach(() => {
    resetAllStores();
    useHubStore.setState({
      status: 'connected',
      joined: true,
      deviceId: 'pc',
      room: A,
      devices: [pc, tv, phone],
      rooms: [{ id: A, name: 'Server A', active: 'pc' }, { id: B, active: 'phone' }],
    });
  });

  it('groups the players by music server, named as in the app', () => {
    renderWithProviders(<HubPlayOnList />);
    const serverA = screen.getByRole('region', { name: 'Server A' });
    const unnamed = screen.getByRole('region', { name: i18n.t('player.hubRoomUnnamed') });
    expect(within(serverA).getByText(/^PC/)).toBeTruthy();
    expect(within(serverA).getByText('TV')).toBeTruthy();
    expect(within(unnamed).getByText('Phone')).toBeTruthy();
  });

  it('numbers servers with the same name', () => {
    useHubStore.setState({ rooms: [{ id: A, name: 'Server A', n: 1, active: 'pc' }, { id: B, name: 'Server A', n: 2, active: 'phone' }] });
    renderWithProviders(<HubPlayOnList />);
    expect(screen.getByRole('region', { name: 'Server A (1)' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Server A (2)' })).toBeTruthy();
  });

  it('moves music only within its own server; a player of another server is shown, not offered', () => {
    const send = vi.fn();
    hubSession.send = send;
    renderWithProviders(<HubPlayOnList />);

    fireEvent.click(screen.getByRole('button', { name: /TV/ }));
    expect(send).toHaveBeenCalledWith({ t: 'transfer', to: 'tv' });

    expect(screen.queryByRole('button', { name: /Phone/ })).toBeNull();
    expect(screen.getByText(i18n.t('player.hubRoomElsewhere'))).toBeTruthy();
    // Its server's active device is not this room's player: the PC stays marked as playing here.
    expect(screen.getByRole('button', { name: /PC/ }).className).toContain('hub-device-row--active');
    hubSession.send = null;
  });

  it('looks as it always did with one server', () => {
    useHubStore.setState({ devices: [pc, tv], rooms: [{ id: A, name: 'Server A', active: 'pc' }] });
    renderWithProviders(<HubPlayOnList />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('button', { name: /TV/ })).toBeTruthy();
  });
});
