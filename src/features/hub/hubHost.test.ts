import { describe, expect, it } from 'vitest';

import { hubAddressEncryptedByDefault, toHubWsUrl } from './hubAddress';
import { isLocalHubHost } from './hubHost';

describe('local hub hosts', () => {
  it('recognises loopback, private and link-local addresses', () => {
    for (const host of ['localhost', '127.0.0.1', '10.0.0.9', '172.16.4.2', '172.31.255.1', '192.168.1.50',
      '169.254.10.1', '100.100.20.3', '[::1]', '::1', '[fd12:3456::1]', '[fe80::1]']) {
      expect(isLocalHubHost(host), host).toBe(true);
    }
  });

  it('recognises names that only resolve on the local network', () => {
    for (const host of ['nas', 'hub.local', 'hub.lan', 'box.home.arpa', 'pi.internal', 'HUB.LOCAL.']) {
      expect(isLocalHubHost(host), host).toBe(true);
    }
  });

  it('treats public addresses and names as not local', () => {
    for (const host of ['hub.example.com', '8.8.8.8', '172.32.0.1', '192.169.1.1', '100.128.0.1',
      '[2001:db8::1]', 'local.example.com', '999.1.1.1', '0.0.0.0', '[::ffff:c0a8:105]', 'box.tailnet.ts.net', '']) {
      expect(isLocalHubHost(host), host).toBe(false);
    }
  });
});

describe('hub address to socket address', () => {
  it('connects encrypted when no scheme is given for a public host', () => {
    expect(toHubWsUrl('hub.example.com')).toBe('wss://hub.example.com/ws');
    expect(toHubWsUrl('hub.example.com:5533')).toBe('wss://hub.example.com:5533/ws');
    expect(toHubWsUrl('203.0.113.7:5533')).toBe('wss://203.0.113.7:5533/ws');
  });

  it('connects plainly when no scheme is given for a local host', () => {
    expect(toHubWsUrl('192.168.1.50:5533')).toBe('ws://192.168.1.50:5533/ws');
    expect(toHubWsUrl('localhost:5533')).toBe('ws://localhost:5533/ws');
    expect(toHubWsUrl('nas:5533')).toBe('ws://nas:5533/ws');
    expect(toHubWsUrl('hub.local')).toBe('ws://hub.local/ws');
  });

  it('keeps a port that is the default of the other scheme', () => {
    expect(toHubWsUrl('192.168.1.5:443')).toBe('ws://192.168.1.5:443/ws');
    expect(toHubWsUrl('nas:443')).toBe('ws://nas:443/ws');
    expect(toHubWsUrl('hub.example.com:80')).toBe('wss://hub.example.com:80/ws');
  });

  it('judges the host by what the address really points at', () => {
    // The part before @ is a user name, not the host.
    expect(toHubWsUrl('192.168.1.1@hub.example.com')).toBe('wss://192.168.1.1@hub.example.com/ws');
    expect(toHubWsUrl('localhost.example.com')).toBe('wss://localhost.example.com/ws');
  });

  it('says when it chose encryption for an address without a scheme', () => {
    expect(hubAddressEncryptedByDefault('hub.example.com:5533')).toBe(true);
    expect(hubAddressEncryptedByDefault('box.tailnet.ts.net')).toBe(true);
    expect(hubAddressEncryptedByDefault('192.168.1.50:5533')).toBe(false);
    expect(hubAddressEncryptedByDefault('https://hub.example.com')).toBe(false);
    expect(hubAddressEncryptedByDefault('http://hub.example.com')).toBe(false);
    expect(hubAddressEncryptedByDefault('')).toBe(false);
    expect(hubAddressEncryptedByDefault('not a host')).toBe(false);
  });

  it('keeps the scheme the user typed', () => {
    expect(toHubWsUrl('http://hub.example.com:5533')).toBe('ws://hub.example.com:5533/ws');
    expect(toHubWsUrl('https://192.168.1.50')).toBe('wss://192.168.1.50/ws');
    expect(toHubWsUrl('ws://hub.example.com/socket')).toBe('ws://hub.example.com/socket');
    expect(toHubWsUrl('wss://hub.example.com')).toBe('wss://hub.example.com/ws');
  });

  it('refuses other schemes and empty input', () => {
    expect(toHubWsUrl('ftp://hub.example.com')).toBeNull();
    expect(toHubWsUrl('   ')).toBeNull();
  });
});
