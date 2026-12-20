import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSvg } from '../src/svg.ts';

const wrap = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}</svg>`;

test('ícone normal (estilo Lucide/Tabler) passa e mantém as formas', () => {
  const r = parseSvg(wrap('<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/><circle cx="12" cy="12" r="3"/></g>'));
  assert.ok(r);
  assert.equal(r.viewBox, '0 0 24 24');
  assert.match(r.body, /<path d="M12 2l3 7h7l-5\.5 4\.5L18 21l-6-4-6 4 1\.5-7\.5L2 9h7z"\/>/);
  assert.match(r.body, /<circle cx="12" cy="12" r="3"\/>/);
});

test('cores fixas viram currentColor e none continua none', () => {
  const r = parseSvg(wrap('<path fill="#ff0000" stroke="none" d="M0 0h4v4z"/>'))!;
  assert.match(r.body, /fill="currentColor"/);
  assert.match(r.body, /stroke="none"/);
});

test('recusa manipuladores de evento, inclusive os que escapavam do filtro antigo', () => {
  for (const bad of [
    '<path/onclick=alert(1) d="M0 0"/>',
    '<path d="M0 0"onmouseover=alert(1)/>',
    '<path d="M0 0" onclick=alert(1)/>',
    '<path\nonclick=alert(1) d="M0 0"/>',
    '<path/onload=alert(1)>',
    '<path d="M0 0" ONCLICK="alert(1)"/>',
  ]) {
    const r = parseSvg(wrap(bad));
    assert.ok(!r || !/on\w+\s*=/i.test(r.body), `deixou passar: ${bad} => ${r?.body}`);
  }
});

test('recusa tags fora da lista', () => {
  for (const tag of ['<script>alert(1)</script>', '<foreignObject><div/></foreignObject>', '<use href="#a"/>', '<image href="x"/>', '<style>*{}</style>', '<a href="javascript:x"><path d="M0 0"/></a>', '<animate attributeName="x"/>', '<set attributeName="x"/>', '<svg><path d="M0 0"/></svg>', '<text>oi</text>', '<![CDATA[x]]>', '<iframe src="x"/>']) {
    assert.equal(parseSvg(wrap(tag)), undefined, tag);
  }
});

test('atributos perigosos são descartados, não copiados', () => {
  const r = parseSvg(wrap('<path d="M0 0" style="background:url(http://x)" class="a" href="javascript:x" xlink:href="javascript:x" data-x="1"/>'))!;
  assert.equal(r.body, '<path d="M0 0"/>');
});

test('recusa url() externo e esquemas em atributos permitidos', () => {
  assert.equal(parseSvg(wrap('<path d="M0 0" clip-path="url(http://evil/x)"/>')), undefined);
  assert.equal(parseSvg(wrap('<path d="javascript:alert(1)"/>')), undefined);
  assert.equal(parseSvg(wrap('<path transform="url(x)" d="M0 0"/>')), undefined);
});

test('degradê com referência interna funciona', () => {
  const r = parseSvg(wrap('<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M0 0h4v4z" clip-path="url(#g1)"/>'));
  assert.ok(r);
  assert.match(r.body, /<linearGradient id="g1"/);
});

test('tags desbalanceadas, texto solto e < perdido recusam', () => {
  assert.equal(parseSvg(wrap('<g><path d="M0 0"/>')), undefined);
  assert.equal(parseSvg(wrap('<path d="M0 0"/></g>')), undefined);
  assert.equal(parseSvg(wrap('oi<path d="M0 0"/>')), undefined);
  assert.equal(parseSvg(wrap('<path d="M0 0"/><')), undefined);
});

test('viewBox ausente ou inválido recusa', () => {
  assert.equal(parseSvg('<svg><path d="M0 0"/></svg>'), undefined);
  assert.equal(parseSvg('<svg viewBox="0 0 a b"><path d="M0 0"/></svg>'), undefined);
});
