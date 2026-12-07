import { describe, expect, it } from 'vitest';
import { hubServerName, MAX_HUB_SERVER_NAME } from './hubServerName';

const server = (name: string, extra: { url?: string; alternateUrl?: string; username?: string } = {}) => ({
  name,
  url: extra.url ?? 'https://Music.Example.com:4533/navidrome/',
  alternateUrl: extra.alternateUrl,
  username: extra.username ?? 'Alice',
});

describe('hubServerName', () => {
  it('sends the name the user gave the server, trimmed', () => {
    expect(hubServerName(server('  Server A  '))).toBe('Server A');
  });

  it('sends nothing without a name or a server', () => {
    expect(hubServerName(server(''))).toBeUndefined();
    expect(hubServerName(server('   '))).toBeUndefined();
    expect(hubServerName(null)).toBeUndefined();
  });

  it('never sends the address: a name that is or contains it counts as no name', () => {
    // Sign-in names a new server after its address, invites after the host.
    expect(hubServerName(server('https://Music.Example.com:4533/navidrome/'))).toBeUndefined();
    expect(hubServerName(server('music.example.com:4533'))).toBeUndefined();
    expect(hubServerName(server('music.example.com'))).toBeUndefined();
    expect(hubServerName(server('Home (music.example.com)'))).toBeUndefined();
    expect(hubServerName(server('192.0.2.20', { alternateUrl: 'http://192.0.2.20:4533/navidrome' }))).toBeUndefined();
  });

  it('never sends the user name', () => {
    expect(hubServerName(server('alice'))).toBeUndefined();
    expect(hubServerName(server(' Alice '))).toBeUndefined();
  });

  it('drops control characters and cuts at 40 characters without splitting one', () => {
    expect(hubServerName(server('Server\u0000 A\n'))).toBe('Server A');
    const long = '音'.repeat(50);
    expect(hubServerName(server(long))).toBe('音'.repeat(MAX_HUB_SERVER_NAME));
    expect(hubServerName(server(`${'a'.repeat(39)}😀x`))).toBe(`${'a'.repeat(39)}😀`);
  });
});
