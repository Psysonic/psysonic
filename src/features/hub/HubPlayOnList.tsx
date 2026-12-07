import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HubDeviceIcon } from './HubDeviceIcon';
import { useHubStore, type HubDevice, type HubRemoteState } from './hubStore';
import { hubSelectOutput, hubTransferTo } from './hubSession';
import { deviceCompatible } from './compat';
import { HubControlSwitch } from './HubControlSwitch';
import { hubRoomLabel, inOwnRoom } from './hubRooms';

/** What a device is playing, as "Title — Artist" (only for the one playing through the hub). */
function nowPlayingOn(device: HubDevice, state: HubRemoteState | null): string {
  if ((device.castFrom && !device.active) || !state?.playing || state.from !== device.id || !state.title) return '';
  return state.artist ? `${state.title} — ${state.artist}` : state.title;
}

/** The players of one music server + account, under the name the user gave that server. */
function RoomGroup({ label, children }: { label: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className="hub-room" aria-labelledby={headingId}>
      <h3 id={headingId} className="hub-room__name">{label}</h3>
      {children}
    </section>
  );
}

/**
 * The players on the hub and the "Hub control" switch: the body of every Play on menu; a
 * `className` lets a layout restyle it (bigger rows on a touch screen). Picking a device moves
 * playback there; while this device plays on its own, or the connection is not up, the rows only
 * show what the others play (a pick could not be sent).
 *
 * With several music servers on the hub the players are grouped by server, as on the hub's own page
 * (docs/PROTOCOL.md, "Rooms"). Each server plays on its own: players of another server are listed
 * but cannot be picked, since the queue moves through the music server.
 */
export function HubPlayOnList({ onPicked, className }: { onPicked?: () => void; className?: string }) {
  const { t } = useTranslation();
  const devices = useHubStore(s => s.devices);
  const myId = useHubStore(s => s.deviceId);
  const joined = useHubStore(s => s.joined);
  const connected = useHubStore(s => s.status === 'connected');
  const serverCheck = useHubStore(s => s.serverCheck);
  const remoteState = useHubStore(s => s.remoteState);
  const rooms = useHubStore(s => s.rooms);
  const room = useHubStore(s => s.room);

  // Remote-only pages (kind "web") can't play audio, so they aren't valid targets.
  const players = devices.filter(d => d.kind !== 'web');
  const here = (d: HubDevice) => inOwnRoom({ devices, deviceId: myId, room }, d);
  // Every server has its own active device; only the one of this device's server is "the" player.
  const active = players.find(d => d.active && here(d));
  // The queue moves through the music server, so a device on another server/account cannot take over.
  const source = active ?? players.find(d => d.id === myId);

  const row = (d: HubDevice) => {
    const isActive = d.id === active?.id;
    const elsewhere = !here(d);
    const playing = elsewhere ? '' : nowPlayingOn(d, remoteState);
    const body = (
      <>
        <HubDeviceIcon device={d} cast size={16} />
        {isActive && d.castFrom && <span className="hub-cast-source">{t('player.hubCastingFrom', { name: d.castFrom })}</span>}
        <span className="hub-device-row__name">
          {d.name}{d.id === myId ? ` (${t('settings.hubThisDevice')})` : ''}
          {playing && <span className="hub-device-row__playing">{playing}</span>}
          {elsewhere && <span className="visually-hidden">{t('player.hubRoomElsewhere')}</span>}
        </span>
      </>
    );
    const cls = `hub-device-row${isActive || d.follower ? ' hub-device-row--active' : ''}`;
    // On its own (or not connected) this device can't move playback anywhere, and music never moves
    // to another server: those rows are for looking only.
    if (!joined || !connected || elsewhere) {
      return (
        <div key={d.id} className={`${cls} hub-device-row--info${elsewhere ? ' hub-device-row--elsewhere' : ''}`} title={elsewhere ? t('player.hubRoomElsewhere') : undefined}>
          {body}
        </div>
      );
    }
    const blocked = !isActive && !deviceCompatible(source, d, serverCheck);
    return (
      <div key={d.id} className="hub-output">
        <button type="button" className={cls} disabled={blocked}
          title={blocked ? t('player.hubDifferentServer') : isActive && d.castFrom ? t('player.hubCastingFrom', { name: d.castFrom }) : undefined}
          onClick={() => { if (!isActive || players.some(device => device.follower)) hubTransferTo(d.id); onPicked?.(); }}>
          {body}
        </button>
        {d.groupCapable && (
          <label className="hub-output-check">
            <input type="checkbox" aria-label={d.name} checked={isActive || !!d.follower}
              disabled={blocked} onChange={event => hubSelectOutput(d.id, event.target.checked)} />
          </label>
        )}
      </div>
    );
  };

  // One server looks as it always did; several get one group each, in the hub's order.
  const grouped = rooms.length > 1;
  const listed = new Set(rooms.map(r => r.id));

  return (
    <div className={className ? `hub-device-list ${className}` : 'hub-device-list'}>
      <div className="hub-picker-header">
        <span className="hub-device-title">{t('player.hubPlayOn')}</span>
        <HubControlSwitch />
      </div>
      {grouped ? (
        <>
          {rooms.map(r => {
            const inRoom = players.filter(d => d.room === r.id);
            return inRoom.length
              ? <RoomGroup key={r.id} label={hubRoomLabel(r, t)}>{inRoom.map(row)}</RoomGroup>
              : null;
          })}
          {players.filter(d => !d.room || !listed.has(d.room)).map(row)}
        </>
      ) : players.map(row)}
    </div>
  );
}
