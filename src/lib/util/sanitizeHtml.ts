import { toWebUrl } from '@/lib/util/webUrl';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Formatting elements kept as they are (without any attributes). */
const ALLOWED_TAGS = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 'br', 'p', 'ul', 'ol', 'li', 'blockquote',
]);

/**
 * Elements dropped together with everything inside them: their content is
 * code, markup the user never sees as text, or a resource the WebView would
 * fetch. Every other unknown element is unwrapped and only its text survives.
 */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'template', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal',
  'svg', 'math', 'canvas', 'img', 'picture', 'video', 'audio', 'source', 'track',
  'form', 'input', 'button', 'select', 'option', 'textarea', 'title', 'head', 'meta', 'link', 'base',
]);

/**
 * Turns server-provided HTML (artist / album biographies, album notes) into a
 * small, inert subset before it reaches `dangerouslySetInnerHTML`.
 *
 * Allowlist, not blocklist: the input is parsed with `DOMParser` (scripting
 * disabled, nothing executes or loads) and a fresh tree is built from it. Only
 * the tags in `ALLOWED_TAGS` survive, always without attributes; a link keeps
 * only an `href` that `toWebUrl` accepts (absolute http/https), otherwise it
 * degrades to its text. Namespaced content (SVG, MathML) never survives.
 *
 * Containers that render the result should route link clicks through
 * `sanitizedHtmlLinkProps` so a link never navigates the app window.
 */
export function sanitizeHtml(html: string): string {
  const source = new DOMParser().parseFromString(html, 'text/html');
  const target = document.implementation.createHTMLDocument('');
  const root = target.createElement('div');
  copyAllowedChildren(source.body, root, target);
  return root.innerHTML;
}

function copyAllowedChildren(from: Node, to: Node, doc: Document): void {
  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      to.appendChild(doc.createTextNode(child.textContent ?? ''));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;

    const element = child as Element;
    const tag = element.localName;
    if (element.namespaceURI !== HTML_NAMESPACE || DROP_WITH_CONTENT.has(tag)) continue;
    if (!ALLOWED_TAGS.has(tag)) {
      copyAllowedChildren(element, to, doc);
      continue;
    }

    if (tag === 'a') {
      const href = toWebUrl(element.getAttribute('href'));
      if (!href) {
        copyAllowedChildren(element, to, doc);
        continue;
      }
      const link = doc.createElement('a');
      link.setAttribute('href', href);
      link.setAttribute('rel', 'noopener noreferrer');
      copyAllowedChildren(element, link, doc);
      to.appendChild(link);
      continue;
    }

    const clean = doc.createElement(tag);
    copyAllowedChildren(element, clean, doc);
    to.appendChild(clean);
  }
}
