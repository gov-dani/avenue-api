/** Comandos de barra do bot: /perfil, /ranking e /diario. Usam as mesmas regras do site. */
import { MessageFlags, type ChatInputCommandInteraction, type Client } from 'discord.js';
import type { FastifyBaseLogger } from 'fastify';
import { COMMANDS, dailyEmbed, profileEmbed, rankingEmbed, siteUrl } from './bot-rules.js';
import { dailyView, openChest } from './daily.js';
import { queryOne } from './db.js';
import { eloFor, withSpecialElo } from './elo.js';
import type { Embed } from './notify.js';
import { weekOf } from './period.js';
import { checkin } from './progress.js';
import { coinBalance } from './shop.js';
import { findById, isWhitelisted, listUsers } from './users.js';
import { gainedBetween, positionFor, topByXp, totalXp } from './xp.js';

const COOLDOWN_MS = 3000;
const lastUse = new Map<string, number>();

async function userByDiscord(discordId: string) {
  const row = await queryOne<{ id: number }>('SELECT id FROM users WHERE discord_id = ?', [discordId]);
  return row ? findById(row.id) : undefined;
}

const noAccount = () => `Você ainda não tem conta na Avenue. Entre com o Discord em ${siteUrl('/login')} e tente de novo.`;

async function perfil(i: ChatInputCommandInteraction): Promise<Embed | string> {
  const target = i.options.getUser('pessoa') ?? i.user;
  const own = target.id === i.user.id;
  const user = await userByDiscord(target.id);
  if (!user) return own ? noAccount() : 'Essa pessoa ainda não tem conta na Avenue.';
  const linked = isWhitelisted(user);
  if (!own && !linked) return 'Essa pessoa ainda não criou o perfil na Avenue.';

  const xp = await totalXp(user.id);
  return profileEmbed({
    name: user.display_name || user.username,
    username: linked ? user.username : null,
    elo: withSpecialElo(eloFor(xp), user.discord_id),
    xp,
    position: await positionFor(xp),
    coins: own ? await coinBalance(user.id) : undefined,
  });
}

async function ranking(i: ChatInputCommandInteraction): Promise<Embed> {
  const week = i.options.getString('periodo') === 'semana';
  const w = weekOf();
  const top = week
    ? (await gainedBetween(w.start, w.end, 10)).map((r) => ({ userId: r.user_id, xp: Number(r.s) }))
    : await topByXp(10);
  const users = top.length ? await listUsers(`u.id IN (${top.map((t) => Number(t.userId)).join(',')})`) : [];
  const by = new Map(users.map((u) => [u.id, u]));
  return rankingEmbed(
    top.flatMap((t) => {
      const u = by.get(t.userId);
      return u ? [{ name: u.display_name || u.username, username: u.username, xp: t.xp }] : [];
    }),
    week,
  );
}

async function diario(i: ChatInputCommandInteraction): Promise<Embed | string> {
  const user = await userByDiscord(i.user.id);
  if (!user) return noAccount();

  const check = await checkin(user.id);
  let view = await dailyView(user.id);
  let openedNow = false;
  if (view.chest.state === 'ready') {
    const res = await openChest(user.id);
    openedNow = res.ok && !res.already;
    view = await dailyView(user.id);
  }
  return dailyEmbed({ checkinXp: check.gained, streak: check.streak.current, missions: view.missions, chest: view.chest, openedNow });
}

// ephemeral = só quem chamou vê a resposta
const HANDLERS: Record<string, { run: (i: ChatInputCommandInteraction) => Promise<Embed | string>; ephemeral: boolean }> = {
  perfil: { run: perfil, ephemeral: false },
  ranking: { run: ranking, ephemeral: false },
  diario: { run: diario, ephemeral: true },
};

async function handle(i: ChatInputCommandInteraction, log: FastifyBaseLogger) {
  const command = HANDLERS[i.commandName];
  if (!command) return;
  if (Date.now() - (lastUse.get(i.user.id) ?? 0) < COOLDOWN_MS) {
    await i.reply({ content: 'Calma, espere alguns segundos para usar de novo.', flags: MessageFlags.Ephemeral });
    return;
  }
  lastUse.set(i.user.id, Date.now());

  // O Discord só espera 3 segundos: avisa que recebeu antes de consultar o banco
  await i.deferReply(command.ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  try {
    const out = await command.run(i);
    await i.editReply(typeof out === 'string' ? { content: out } : { embeds: [out], allowedMentions: { parse: [] } });
  } catch (err) {
    log.warn({ err }, `comando /${i.commandName} falhou`);
    await i.editReply({ content: 'Não consegui fazer isso agora. Tente de novo daqui a pouco.' });
  }
}

/** Registra os comandos em cada servidor (aparecem na hora) e passa a responder a eles. */
export function startCommands(client: Client, guildIds: string[], log: FastifyBaseLogger) {
  const served = new Set(guildIds);
  client.once('clientReady', async (c) => {
    for (const id of guildIds) {
      try {
        await c.application.commands.set(COMMANDS, id);
      } catch (err) {
        log.warn({ err, guild: id }, 'não foi possível registrar os comandos do bot');
      }
    }
  });
  client.on('interactionCreate', (i) => {
    if (!i.isChatInputCommand() || !i.guildId || !served.has(i.guildId)) return;
    void handle(i, log).catch((err) => log.warn({ err }, 'não foi possível responder ao comando'));
  });
}
