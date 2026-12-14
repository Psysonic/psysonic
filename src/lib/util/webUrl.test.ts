import { describe, expect, it } from 'vitest';
import { toWebUrl } from '@/lib/util/webUrl';

describe('toWebUrl', () => {
  it('accepts absolute http and https URLs and normalises them', () => {
    expect(toWebUrl('https://example.org')).toBe('https://example.org/');
    expect(toWebUrl(' http://example.org/a?b=1 ')).toBe('http://example.org/a?b=1');
  });

  it('rejects other schemes, including ones disguised with control characters', () => {
    for (const value of ['javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://example.org']) {
      expect(toWebUrl(value), JSON.stringify(value)).toBeNull();
    }
  });

  it('rejects relative URLs, credentials and empty input', () => {
    expect(toWebUrl('/relative')).toBeNull();
    expect(toWebUrl('https://user:pass@example.org/')).toBeNull();
    expect(toWebUrl('https://user@example.org/')).toBeNull();
    expect(toWebUrl('')).toBeNull();
    expect(toWebUrl(null)).toBeNull();
    expect(toWebUrl(undefined)).toBeNull();
  });
});
