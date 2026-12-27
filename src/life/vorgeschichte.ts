import type { GameState } from '../core';
import { HOUSING, currentHome, housing, peekHousing } from './housing';
import { registerYearHook } from './hooks';
import { living, people } from './people';
import { registerLifeCondition } from './rules';
import { registerSceneWhen } from './scenes';
import type { LifeData } from './types';
import { hasFlag } from './util';

/*
 * Vorgeschichte: Bedingungen für das, was die Figur wirklich besitzt, bewohnt oder erlebt hat (Auto, Garten, alter
 * Vermieter, beauftragter Handwerker, frühere Stelle …). Ereignisse setzen damit nichts voraus, was es nie gab.
 */

const lifeOf = (state: GameState) => state.extra.life as LifeData | undefined;

export const besitztAuto = (state: GameState): boolean => (lifeOf(state)?.assets?.cars.length ?? 0) > 0;

export type Wohnart = 'eltern' | 'miete' | 'miethaus' | 'penthouse' | 'wohnung' | 'haus' | 'boot';

/** Wie die Figur gerade wohnt: bei den Eltern, zur Miete oder im Eigentum. */
export function wohnart(state: GameState): Wohnart {
  const home = currentHome(state);
  if (home) return home.id === 'hausboot' ? 'boot' : HOUSING.houses.includes(home.id) ? 'haus' : 'wohnung';
  const rental = peekHousing(state)?.rental;
  if (state.character.age < 18 || !rental || rental === 'eltern') return 'eltern';
  return rental === 'haus' ? 'miethaus' : rental === 'luxus' ? 'penthouse' : 'miete';
}

/** Vor höchstens so vielen Jahren aus einer Mietwohnung ausgezogen. */
export function ausgezogen(state: GameState, jahre: number): boolean {
  const age = peekHousing(state)?.mieteBis;
  return age !== undefined && state.character.age - age <= jahre;
}

/** Hat vor höchstens so vielen Jahren einen Betrieb beauftragt (Ids aus renovations, ohne Angabe jede Arbeit). */
export function handwerkerDa(state: GameState, jahre: number, was?: string[]): boolean {
  const h = peekHousing(state)?.handwerker;
  return !!h && state.character.age - h.age <= jahre && (!was || was.includes(h.was));
}

const hatteStelle = (state: GameState) => (lifeOf(state)?.career ?? []).some((c) => c.toAge < state.character.age);

/** Zeit ohne Stelle: gerade arbeitslos oder mindestens zwei Jahre Abstand zwischen zwei Stellen. */
function jobluecke(state: GameState): boolean {
  const l = lifeOf(state);
  const career = [...(l?.career ?? [])].sort((a, b) => a.fromAge - b.fromAge);
  if (!l || !career.length) return false;
  if (career.some((c, i) => i > 0 && c.fromAge - career[i - 1].toAge >= 2)) return true;
  const last = Math.max(...career.map((c) => c.toAge));
  return (l.job ? l.job.sinceAge : state.character.age) - last >= 2;
}

/** Was eine Klage aus advisors.json voraussetzt (Feld `braucht`). */
const KLAGE: Record<string, (state: GameState) => boolean> = {
  auto: besitztAuto,
  garten: (s) => ['haus', 'miethaus'].includes(wohnart(s)),
  vermieter: (s) => ausgezogen(s, 6),
  handwerker: (s) => handwerkerDa(s, 4),
  stelle: hatteStelle,
};
export const klagePasst = (state: GameState, braucht?: string): boolean => !braucht || KLAGE[braucht](state);

registerLifeCondition('auto', (s, v) => besitztAuto(s) === Boolean(v));
registerLifeCondition('wohnt', (s, v) => [v].flat().includes(wohnart(s)));
registerLifeCondition('ausgezogen', (s, v) => ausgezogen(s, Number(v)));
registerLifeCondition('handwerker', (s, v) => {
  const o = v as { jahre: number; was?: string[] };
  return handwerkerDa(s, o.jahre, o.was);
});
registerLifeCondition('vermietet', (s, v) => (lifeOf(s)?.assets?.homes ?? []).some((h) => !!h.tenant) === Boolean(v));
/** Hatte nie ein Tier dieser Art, auch kein verstorbenes. */
const nieTier = (s: GameState, v: unknown) => !(lifeOf(s)?.pets ?? []).some((p) => p.kind === v);
registerLifeCondition('nieTier', nieTier);
registerSceneWhen('nieTier', nieTier);
/** So viele lebende Eltern mindestens. */
registerLifeCondition('eltern', (s, v) => living(s, 'mutter', 'vater').length >= Number(v));
registerSceneWhen('jobluecke', (s, v) => jobluecke(s) === Boolean(v));
registerSceneWhen('hatEx', (s, v) => people(s).list.some((p) => p.role === 'ex') === Boolean(v));

// Merkt sich beim Jahreswechsel die Mietwohnung. Steht dort im nächsten Jahr eine andere, gab es einen Auszug.
registerYearHook((state, _content, _rng, age) => {
  if (age < 18 || hasFlag(state, 'inHaft')) return;
  const hd = housing(state);
  const rents = !hd.homeUid && hd.rental !== 'eltern';
  const now = rents ? `${state.character.flags.find((f) => f.startsWith('city:')) ?? ''}/${hd.rental}` : null;
  if (hd.miete && hd.miete !== now) hd.mieteBis = age;
  hd.miete = now;
});
