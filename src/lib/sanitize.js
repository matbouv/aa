import { marked } from 'marked';

marked.setOptions({
  gfm: true,
  breaks: true,
});

let domPurifyPromise;

function loadDOMPurify() {
  domPurifyPromise ??= import('dompurify').then((mod) => mod.default ?? mod);
  return domPurifyPromise;
}

const ALLOWED_ELEMENTS = [
  'h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr',
  'strong', 'b', 'em', 'i', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'del', 'span',
];

const ALLOWED_ATTRIBUTES = ['href', 'class', 'target', 'rel'];

export async function safeSetHTML(el, html) {
  if (!el) return;
  if ('setHTML' in Element.prototype) {
    el.setHTML(html, {
      sanitizer: {
        elements: ALLOWED_ELEMENTS,
        attributes: ALLOWED_ATTRIBUTES,
      },
    });
  } else {
    const DOMPurify = await loadDOMPurify();
    el.innerHTML = DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [...ALLOWED_ELEMENTS, '#text'],
      ALLOWED_ATTR: ALLOWED_ATTRIBUTES,
      ALLOW_ARIA_ATTR: false,
      ALLOW_DATA_ATTR: false,
      KEEP_CONTENT: false,
    });
  }
}

export async function renderMarkdownInto(el, markdownText) {
  const rawHtml = marked.parse(String(markdownText ?? ''));
  await safeSetHTML(el, rawHtml);
}
