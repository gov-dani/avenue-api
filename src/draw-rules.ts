import { randomInt } from 'node:crypto';

export interface Player {
  userId: number;
  nick: string;
}
export interface Team {
  name: string;
  players: (Player | { userId: null; nick: string })[];
}
export interface Draw {
  teams: Team[];
  reserves: Player[];
}

export interface Entry {
  userId: number;
  nick: string;
  teamName: string;
  /** Companheiros de um time completo; vazio = inscrição individual */
  members: string[];
}

/** Embaralha sem viés (Fisher-Yates). */
function shuffle<T>(list: T[], pick: (max: number) => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Times completos entram como vieram. Quem se inscreveu sozinho é sorteado em times de `size`;
 * o que não fecha um time fica na reserva. Os times sorteados se chamam "Time N" até alguém renomear.
 */
export function drawTeams(entries: Entry[], size: number, pick: (max: number) => number = randomInt): Draw {
  const teams: Team[] = entries
    .filter((e) => e.members.length > 0)
    .map((e) => ({
      name: e.teamName,
      players: [{ userId: e.userId, nick: e.nick }, ...e.members.map((nick) => ({ userId: null, nick }))],
    }));
  const solos = shuffle(entries.filter((e) => e.members.length === 0), pick).map(({ userId, nick }) => ({ userId, nick }));
  const taken = new Set(teams.map((t) => t.name.toLowerCase()));
  let n = 1;
  while (solos.length >= size) {
    while (taken.has(`time ${n}`)) n++;
    teams.push({ name: `Time ${n++}`, players: solos.splice(0, size) });
  }
  return { teams, reserves: solos };
}
