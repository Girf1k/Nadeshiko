import type { AnkiRenderedCard } from '~/stores/anki';

export type AnkiTemplate = { name: string; Front: string; Back: string; rendered?: AnkiRenderedCard };

export function readCardDesign(response: unknown) {
  // AnkiConnect multi can return raw results or versioned envelopes.
  const unwrap = (entry: unknown) => (entry && typeof entry === 'object' && 'result' in entry ? entry.result : entry);
  const results = (response as { result?: unknown[] } | null)?.result;
  const templates = unwrap(results?.[0]);
  const css = (unwrap(results?.[1]) as { css?: unknown } | null)?.css;
  if (!templates || typeof css !== 'string') return null;
  const cards: AnkiTemplate[] = [];
  for (const [name, entry] of Object.entries(templates)) {
    const card = entry as Partial<AnkiTemplate> | null;
    if (typeof card?.Front === 'string' && typeof card.Back === 'string') {
      cards.push({ name, Front: card.Front, Back: card.Back });
    }
  }
  return cards.length ? { cards, css } : null;
}

export function escapeCardText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// cardsInfo has already applied Anki filters, special fields and cloze ordinals.
export function renderedDesign(cards: AnkiRenderedCard[], design: ReturnType<typeof readCardDesign>) {
  return {
    css: design?.css ?? '',
    cards: cards.map((rendered) => {
      const name = design?.cards[rendered.ord]?.name ?? (design?.cards.length === 1 ? design.cards[0]?.name : '');
      return {
        name:
          design?.cards.length === 1 && cards.length > 1
            ? `${name} #${rendered.ord + 1}`
            : name || `#${rendered.ord + 1}`,
        Front: '',
        Back: '',
        rendered,
      };
    }),
  };
}

// Render common Anki substitutions without treating interpolated field values as template code.
export function renderCardSide(source: string, fields: Map<string, string>, back: boolean, ordinal = 1) {
  const sections: boolean[] = [true];
  let html = '';
  for (const chunk of source.split(/(\{\{[^{}]+\}\})/g)) {
    if (!chunk.startsWith('{{') || !chunk.endsWith('}}')) {
      if (sections.at(-1)) html += chunk;
      continue;
    }
    const key = chunk.slice(2, -2).trim();
    if (key.startsWith('/')) {
      if (sections.length > 1) sections.pop();
      continue;
    }
    if (key.startsWith('#') || key.startsWith('^')) {
      const filled = !!fields.get(key.slice(1).trim())?.trim();
      sections.push(!!sections.at(-1) && (key[0] === '#' ? filled : !filled));
      continue;
    }
    if (!sections.at(-1)) continue;
    const filters = key.split(':');
    const name = filters.pop()?.trim() ?? '';
    let value = fields.get(name) ?? '';
    for (const filter of filters.reverse()) {
      if (filter === 'text') value = value.replace(/<[^>]*>/g, '');
      if (filter === 'hint' && value)
        value = '<a class="hint">' + escapeCardText(name) + '</a><div class="hint">' + value + '</div>';
      if (filter === 'cloze')
        value = value.replace(/\{\{c(\d+)::(.+?)(?:::(.*?))?\}\}/gs, (_, n, answer, hint) =>
          Number(n) !== ordinal ? answer : `<span class="cloze">${back ? answer : `[${hint || '...'}]`}</span>`,
        );
      if (['furigana', 'kanji', 'kana'].includes(filter)) {
        value = value.replace(/ ?([^\s<>[\]]+)\[([^\]]+)\]/g, (_, word, kana) =>
          filter === 'kana' ? kana : filter === 'kanji' ? word : `<ruby>${word}<rt>${kana}</rt></ruby>`,
        );
      }
    }
    html += value;
  }
  return html;
}

const replay =
  '<a class="replay-button soundLink" aria-hidden="true"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><path d="M25 17v30l24-15z"/></svg></a>';

function mediaName(raw: string) {
  let name = raw;
  try {
    name = decodeURIComponent(raw).normalize('NFC');
  } catch {
    // Literal percent in a filename.
  }
  if (Array.from(name).some((char) => char.charCodeAt(0) < 32)) return '';
  return /^[^/\\:?#]+\.(?:png|jpe?g|webp|gif|avif|ttf|otf|woff2?)$/i.test(name) ? name : '';
}

const cssUrl = /url\(\s*(['"]?)([^'"\n()]+?)\1\s*\)/gi;

// Keep markup inert throughout. Never pass Anki HTML to the app document.
export function prepareCard(
  card: AnkiTemplate,
  styling: string,
  values: Map<string, string>,
  back: boolean,
  ordinal = 1,
) {
  const template = document.createElement('template');
  const native = card.rendered;
  let css = native?.css || styling;
  if (native) {
    template.innerHTML = back ? native.answer : native.question;
    // Some AnkiConnect versions prepend the model stylesheet to each face.
    const embedded = template.content.firstElementChild;
    if (embedded?.localName === 'style' && (!css || embedded.textContent?.trim() === css.trim())) {
      css = embedded.textContent ?? css;
      embedded.remove();
    }
  } else {
    const fields = new Map(values);
    fields.set('Card', escapeCardText(card.name));
    const front = renderCardSide(card.Front, fields, false, ordinal);
    fields.set('FrontSide', front);
    template.innerHTML = back ? renderCardSide(card.Back, fields, true, ordinal) : front;
  }
  // BrigadaSOS expands its sentence hint on load. Preserve that presentation
  // declaratively rather than running the template's JavaScript.
  const revealSentence = Array.from(template.content.querySelectorAll('script')).some((script) =>
    /\bdisplayHintedSentence\(\s*\)\s*;/.test(script.textContent ?? ''),
  );
  for (const anchor of template.content.querySelectorAll('a.hint')) {
    const content = anchor.nextElementSibling;
    if (!content?.matches('div.hint')) continue;
    (content as HTMLElement).style.removeProperty('display');
    if (revealSentence && anchor.closest('#sentence_field')) {
      anchor.remove();
      continue;
    }
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    details.className = 'anki-hint';
    summary.textContent = anchor.textContent;
    anchor.replaceWith(details);
    details.append(summary, content);
  }
  for (const node of template.content.querySelectorAll(
    'script,meta,base,link,iframe,object,embed,form,math,template,foreignObject,animate,animateTransform,set,use,image,audio,video,source',
  ))
    node.remove();
  const files = new Set<string>();
  function collect(raw: string) {
    const file = mediaName(raw);
    if (file && files.size < 48) files.add(file);
    return file;
  }
  for (const node of template.content.querySelectorAll('*')) {
    for (const attr of Array.from(node.attributes)) {
      if (/^(on|href|xlink:href|target|action|formaction|srcset|ping|autofocus)/i.test(attr.name))
        node.removeAttribute(attr.name);
    }
    if (node.localName === 'img') {
      const raw = node.getAttribute('src') ?? '';
      const file = collect(raw);
      if (file) node.setAttribute('src', file);
      else if (
        !raw.startsWith('data:image/') &&
        (native || !/^(https:\/\/cdn\.nadeshiko\.co\/|\/assets\/supporters\/smart\/confess\.webp$)/.test(raw))
      )
        node.remove();
    }
  }
  // Replace audio markers in text only, leaving field attributes and CSS intact.
  const walker = document.createTreeWalker(template.content, 4);
  const sounds: Node[] = [];
  const sound = /\[(?:anki:play:[qa]:\d+|sound:[^\]]+)\]/gi;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.localName !== 'style' && node.textContent?.match(sound)) sounds.push(node);
  }
  for (const node of sounds) {
    const replacement = document.createElement('template');
    replacement.innerHTML = escapeCardText(node.textContent ?? '').replace(sound, replay);
    node.parentNode?.replaceChild(replacement.content, node);
  }
  const html = template.innerHTML;
  for (const match of css.matchAll(cssUrl)) collect(match[2] ?? '');
  return { html, css, files: [...files] };
}

export function cardDocument(
  prepared: ReturnType<typeof prepareCard>,
  ordinal: number,
  night: boolean,
  media: ReadonlyMap<string, string>,
) {
  const template = document.createElement('template');
  template.innerHTML = prepared.html;
  for (const image of template.content.querySelectorAll('img')) {
    const file = image.getAttribute('src') ?? '';
    if (!mediaName(file)) continue;
    const url = media.get(file);
    if (url?.startsWith('data:image/')) image.setAttribute('src', url);
    else image.remove();
  }
  const css = prepared.css.replace(cssUrl, (source, _, raw) => {
    const file = mediaName(raw);
    if (!file) return source;
    const url = media.get(file);
    return url && /^data:(font|image)\//.test(url) ? 'url("' + url + '")' : 'none';
  });
  const mode = night ? 'nightMode night_mode' : '';
  const platform = /Mac/.test(navigator.platform) ? 'mac' : /Win/.test(navigator.platform) ? 'win' : 'linux';
  return `<!doctype html><html class="${platform} ${mode}" dir="ltr"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: https://cdn.nadeshiko.co ${location.origin}/assets/supporters/smart/confess.webp; base-uri 'none'; form-action 'none'">
    <style>
    :root{--canvas:${night ? '#2c2c2c' : '#f5f5f5'};--fg:${night ? '#fcfcfc' : '#020202'};font-size:15px}
    body.nightMode{background-color:var(--canvas);color:var(--fg)}
    .anki-hint>summary{cursor:pointer;list-style:none;color:var(--link-color,inherit);text-decoration:underline}
    .anki-hint[open]>summary{display:none}
    body{margin:20px;overflow-wrap:break-word;background:var(--canvas);color:var(--fg);background-size:cover;background-repeat:no-repeat;background-position:top;background-attachment:fixed}
    img{max-width:100%;max-height:95vh}li{text-align:start}pre{text-align:left}
    hr{margin:1em 0;border:0;height:1px;background-color:#737373}
    .replay-button{display:inline-flex;vertical-align:middle;margin:3px;text-decoration:none}
    .replay-button svg{width:40px;height:40px}.replay-button svg circle{fill:white;stroke:#414141}.replay-button svg path{fill:#414141}
    ${css.replace(/<\/style/gi, '<\\/style')}</style></head>
    <body class="card card${ordinal} ${mode}"><div id="qa">${template.innerHTML}</div></body></html>`;
}
