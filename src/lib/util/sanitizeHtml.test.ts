import { describe, expect, it } from 'vitest';
import { sanitizeHtml } from '@/lib/util/sanitizeHtml';

function render(html: string): HTMLDivElement {
  const host = document.createElement('div');
  host.innerHTML = sanitizeHtml(html);
  return host;
}

describe('sanitizeHtml', () => {
  it('keeps text, basic formatting and absolute web links', () => {
    const host = render(
      '<p>An <b>artist</b> from <i>somewhere</i>.<br>More <a href="https://www.example.org/music/Band" target="_blank">on the web</a></p>',
    );

    expect(host.textContent).toBe('An artist from somewhere.More on the web');
    expect(host.querySelector('b')).not.toBeNull();
    expect(host.querySelector('i')).not.toBeNull();
    expect(host.querySelector('br')).not.toBeNull();
    const link = host.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://www.example.org/music/Band');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.hasAttribute('target')).toBe(false);
  });

  it('drops a javascript: link hidden behind a tab entity inside the scheme', () => {
    const host = render('<a href="java&#9;script:alert(1)">click</a>');
    expect(host.querySelector('a')).toBeNull();
    expect(host.textContent).toBe('click');
  });

  it('drops javascript: links with newline entities, mixed case and leading whitespace', () => {
    for (const href of ['jav&#x0A;ascript:alert(1)', 'JaVaScRiPt:alert(1)', '  javascript:alert(1)', 'vbscript:msgbox(1)']) {
      const host = render(`<a href="${href}">x</a>`);
      expect(host.querySelector('a'), href).toBeNull();
    }
  });

  it('drops xlink:href links and anything else inside SVG or MathML', () => {
    const host = render(
      '<svg><a xlink:href="javascript:alert(1)"><text>svg link</text></a></svg>'
      + '<math><mtext><a href="javascript:alert(1)">math</a></mtext></math>after',
    );
    expect(host.querySelector('a, svg, math')).toBeNull();
    expect(host.innerHTML).not.toMatch(/javascript/i);
    expect(host.textContent).toBe('after');
  });

  it('drops data:, file:, relative and credential-carrying links but keeps their text', () => {
    const host = render(
      '<a href="data:text/html,<script>alert(1)</script>">a</a>'
      + '<a href="file:///etc/passwd">b</a>'
      + '<a href="/relative">c</a>'
      + '<a href="https://user:pass@example.org/">d</a>',
    );
    expect(host.querySelector('a')).toBeNull();
    expect(host.textContent).toBe('abcd');
  });

  it('removes event handlers, style and srcset from every element', () => {
    const host = render(
      '<p onclick="alert(1)" style="background:url(https://tracker.example/p.png)">x</p>'
      + '<b onmouseover="alert(1)" class="c" id="i">y</b>',
    );
    for (const el of Array.from(host.querySelectorAll('*'))) {
      expect(el.attributes.length, el.outerHTML).toBe(0);
    }
    expect(host.textContent).toBe('xy');
  });

  it('removes scripts, styles, frames, forms and remote images including their content', () => {
    const host = render(
      'a<script>alert(1)</script><style>p{}</style><iframe src="https://example.org"></iframe>'
      + '<img src="https://tracker.example/p.png" srcset="https://tracker.example/2.png 2x" onerror="alert(1)">'
      + '<form action="https://example.org"><input value="v"><button>go</button></form>'
      + '<object data="x"></object><embed src="x"><template><img src=x onerror=alert(1)></template>b',
    );
    expect(host.querySelector('script, style, iframe, img, form, input, button, object, embed, template')).toBeNull();
    expect(host.textContent).toBe('ab');
  });

  it('cannot be tricked into new markup by parser round trips (noscript, comments, entities)', () => {
    const host = render(
      '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>'
      + '<!-- <img src=x onerror=alert(1)> -->'
      + '&lt;img src=x onerror=alert(1)&gt;',
    );
    expect(host.querySelector('img, noscript')).toBeNull();
    expect(host.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('unwraps unknown elements and keeps their text', () => {
    const host = render('<font color="red"><span data-x="1">kept</span></font><custom-el>also</custom-el>');
    expect(host.innerHTML).toBe('keptalso');
  });

  it('returns an empty string for empty input', () => {
    expect(sanitizeHtml('')).toBe('');
  });
});
