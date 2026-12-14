/**
 * Normalises `value` to an absolute `http:` / `https:` URL, or returns `null`.
 *
 * Parsing goes through `new URL`, which strips the tab / newline characters a
 * browser also ignores inside a scheme, so `java&#9;script:` style tricks end
 * up as their real (rejected) protocol instead of slipping past a prefix test.
 * URLs with embedded credentials are rejected as well: they are a common way to
 * disguise the real host in a link label.
 */
export function toWebUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
