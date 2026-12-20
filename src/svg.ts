import type { IconSvg } from './badges.js';

/*
 * Sanitizador de SVG por lista de permissão. O SVG recebido nunca é reaproveitado como texto: ele é lido em
 * pedaços (tags e atributos) e o resultado é montado de novo só com o que está nas listas abaixo.
 * Tudo que for estranho (tag fora da lista, '<' solto, atributo mal separado como <path/onclick=...>) recusa o ícone.
 * Isso importa porque o corpo vai para o site via dangerouslySetInnerHTML.
 */

const TAGS = new Map(
  ['g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'stop'].map((t) => [t.toLowerCase(), t]),
);

// Só atributos de desenho. Qualquer outro (on*, href, style, class, data-*...) é descartado.
const ATTRS = new Map(
  [
    'd', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
    'fill-rule', 'clip-rule', 'fill-opacity', 'stroke-opacity', 'opacity', 'transform', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
    'width', 'height', 'points', 'offset', 'stop-color', 'stop-opacity', 'id', 'clip-path', 'mask', 'fx', 'fy', 'vector-effect',
    'gradientUnits', 'gradientTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'spreadMethod',
  ].map((a) => [a.toLowerCase(), a]),
);

const MAX_BODY = 12_000;
const MAX_DEPTH = 12;
const NO_ID = /^[A-Za-z][\w-]{0,40}$/;
const SAFE_VALUE = /^[\w\s#.,()%+:/-]*$/;
const SCHEME = /javascript:|vbscript:|data:/i;

/** Valor aceito para o atributo, ou undefined para descartar o atributo. null = recusa o ícone inteiro. */
function cleanValue(name: string, raw: string): string | undefined | null {
  const v = raw.trim();
  if (name === 'id') return NO_ID.test(v) ? v : null;
  if (name === 'clip-path' || name === 'mask') return /^url\(#[A-Za-z][\w-]{0,40}\)$/.test(v) || v === 'none' ? v : null;
  if (name === 'fill' || name === 'stroke') {
    // Cores fixas viram currentColor: a badge usa a cor escolhida na gestão
    return v === 'none' || v === 'currentColor' ? v : 'currentColor';
  }
  if (!SAFE_VALUE.test(v) || SCHEME.test(v) || /url\(/i.test(v)) return null;
  return v;
}

function cleanBody(input: string): string | undefined {
  const token = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s[^<>]*)?)>|([^<]+)|(<)/g;
  const stack: string[] = [];
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = token.exec(input))) {
    const [, closing, rawName, rawAttrs, text, stray] = m;
    if (stray) return undefined;
    if (text !== undefined) {
      if (text.trim()) return undefined; // texto solto (<text>, CDATA...) não é permitido
      continue;
    }
    const tag = TAGS.get(rawName!.toLowerCase());
    if (!tag) return undefined;

    if (closing) {
      if (rawAttrs!.trim() || stack.pop() !== tag) return undefined;
      out += `</${tag}>`;
      continue;
    }

    let attrs = rawAttrs!;
    const selfClose = /\/\s*$/.test(attrs);
    if (selfClose) attrs = attrs.replace(/\/\s*$/, '');

    // Atributos: cada um precisa vir depois de espaço e bem formado, senão recusa (pega <path/onclick=...>)
    let kept = '';
    const attr = /\s+([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
    let at = 0;
    while (at < attrs.length) {
      attr.lastIndex = at;
      const a = attr.exec(attrs);
      if (!a) {
        if (attrs.slice(at).trim() === '') break;
        return undefined;
      }
      at = attr.lastIndex;
      const name = ATTRS.get(a[1]!.toLowerCase());
      if (!name) continue;
      const value = cleanValue(name, a[2] ?? a[3] ?? a[4] ?? '');
      if (value === null) return undefined;
      if (value === undefined) continue;
      kept += ` ${name}="${value}"`;
    }

    if (!selfClose) {
      stack.push(tag);
      if (stack.length > MAX_DEPTH) return undefined;
    }
    out += `<${tag}${kept}${selfClose ? '/' : ''}>`;
    if (out.length > MAX_BODY) return undefined;
  }
  return stack.length === 0 ? out : undefined;
}

/**
 * Transforma o texto de um .svg em { viewBox, body } pronto para o perfil, ou undefined se não servir.
 * Cores fixas viram currentColor, para a badge usar a cor escolhida na gestão.
 */
export function parseSvg(text: string): IconSvg | undefined {
  const t = text
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<(title|desc|metadata)\b[\s\S]*?<\/\1>/gi, '')
    .trim();

  const m = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/i.exec(t);
  if (!m) return undefined;
  const attrs = m[1]!;

  let viewBox = /\bviewBox\s*=\s*["']([\d.\s,-]+)["']/i.exec(attrs)?.[1]?.trim().replace(/,/g, ' ');
  if (!viewBox) {
    const w = /\bwidth\s*=\s*["']?([\d.]+)/i.exec(attrs)?.[1];
    const h = /\bheight\s*=\s*["']?([\d.]+)/i.exec(attrs)?.[1];
    if (!w || !h) return undefined;
    viewBox = `0 0 ${w} ${h}`;
  }
  if (viewBox.split(/\s+/).length !== 4 || viewBox.split(/\s+/).some((n) => Number.isNaN(Number(n)))) return undefined;

  const body = cleanBody(m[2]!);
  if (!body) return undefined;
  return { viewBox, body };
}
