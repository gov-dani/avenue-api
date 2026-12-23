import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dmEmbed, logLine, merge } from '../src/activity-notice-rules.js';

const d = { userId: 1, discordId: '123', voice: 2, messages: 1 };

test('entregas da mesma pessoa são somadas sem alterar as originais', () => {
  const out = merge([d, { ...d, voice: 1, messages: 0 }, { ...d, discordId: '456' }]);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0]!.voice, out[0]!.messages, d.voice], [3, 1, 2]);
});

test('o log mostra quem, quanto e de onde veio', () => {
  assert.equal(logLine(d), '<@123>: **+3 XP** e **+3 AV9coins** (2 por call e 1 por mensagens)');
  assert.match(logLine({ ...d, messages: 0 }), /\(2 por call\)$/);
});

test('a DM avisa quando o ganho muda o elo', () => {
  assert.equal(dmEmbed(d, 3).title, 'Você ganhou por participar');
  // 300 XP é onde começa o Bronze
  assert.match(dmEmbed(d, 300).title, /^Você subiu para /);
});
