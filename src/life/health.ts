import { kill, type GameState, type Rng } from '../core';
import { jobDef } from './career';
import { people } from './people';
import type { LifeContent } from './types';
import { addStat, clamp, clone, formatMoney, hasFlag, life, log, setFlag, withRng } from './util';
import { world } from './world';
import { bodyAge, costFactor } from './hooks';
import { tr } from '../i18n';

/*
 * Gesundheit: Krankheiten mit Risikofaktoren, Behandlung, Sucht und Lebensstil.
 * Daten: content/de/diseases.json. Rechenweg pro Jahr und Krankheit:
 *   Chance = base · 2^((Alter − ageFrom) / ageDouble) · Risikofaktoren (höchstens 50 %).
 * Akute Krankheiten (duration 1) wirken einmal, danach sind sie überstanden oder hinterlassen Folgen (folge).
 * Andere heilen in Behandlung Jahr für Jahr oder werden nach CHRONISCH_NACH Jahren chronisch. manage heißt: von Anfang an
 * chronisch. Chronisches meldet sich mit Schüben (schub). Die Krankenakte merkt sich alles, auch für die Todesursache.
 * Behandelt sinkt das Sterberisiko auf ein Drittel und der jährliche Schaden auf die Hälfte.
 * In Ländern ohne gesetzliche Krankenversicherung (USA) kostet Behandlung das Zwölffache.
 * Der Körper erholt sich: Liegt die Gesundheit unter dem Richtwert fürs Alter (90 bis 40, ab 40 jährlich
 * 0,8 weniger), holt sie jedes Jahr 15 % des Abstands auf. Chronische Krankheiten arbeiten dagegen.
 */

export function healthBaseline(age: number): number {
  return Math.max(35, 90 - Math.max(0, age - 40) * 0.8);
}

export interface DiseaseDef {
  id: string;
  name: string;
  emoji: string;
  minAge: number;
  maxAge?: number;
  base: number;
  ageFrom?: number;
  ageDouble?: number;
  gender?: 'f' | 'm';
  risks?: Record<string, number | Record<string, number>>;
  onset: number;
  yearly?: number;
  happiness?: number;
  smarts?: number;
  fitness?: number;
  duration?: number;
  chronic?: boolean;
  /** Behandlung lindert nur, heilt nicht (z. B. Bluthochdruck). */
  manage?: boolean;
  fatal?: number;
  fatalAge?: number;
  needsJob?: boolean;
  treat?: { cost: number; success: number; label: string };
  /** Bleibende Folge nach einer akuten Krankheit. Chance ohne Behandlung, mit Reha die Hälfte. */
  folge?: { id: string; chance: number };
  /** Dieser Eintrag ist selbst eine Folge und zählt nicht als eigene Krankheit. */
  folgeVon?: string;
  /** Jährliche Chance, dass es unbehandelt von allein vergeht. */
  selbst?: number;
  /** Chronisches, das bis zu oder ab einem Alter verschwinden kann (Asthma, Migräne). */
  abklingen?: { bis?: number; ab?: number; chance: number };
  /** Faktor auf das Risiko, wenn man es schon einmal überstanden hat. */
  rueckfall?: number;
  /** Texte für schlechte Phasen. */
  schub?: string[];
  /** Todesursache, wenn man damit stirbt, und wie nahe sie liegt (höher gewinnt). */
  tod?: string;
  todRang?: number;
}

export interface Illness {
  id: string;
  sinceAge: number;
  treated: boolean;
  /** Trotz Behandlung nicht verschwunden (manage-Krankheiten sind es immer). */
  chronisch?: boolean;
  /** Alter beim Beginn der Behandlung. */
  seitBehandlung?: number;
}

/** Eintrag der Krankenakte: Alter bei Diagnose und, wenn überstanden, beim Ende. */
export interface AkteEintrag {
  id: string;
  von: number;
  bis?: number;
}

/** So viele Jahre Behandlung ohne Heilung, dann gilt eine Krankheit als chronisch. */
const CHRONISCH_NACH = 4;

function illnesses(state: GameState): Illness[] {
  const l = life(state);
  l.illnesses ??= [];
  return l.illnesses;
}

export function activeIllnesses(state: GameState, content: LifeContent) {
  return illnesses(state).map((i) => ({ ...i, def: content.diseases.find((d) => d.id === i.id)! })).filter((i) => i.def);
}

export const istChronisch = (i: { chronisch?: boolean; def: DiseaseDef }) => !!(i.chronisch || i.def.manage);

/** Gleicht die Akte mit den laufenden Krankheiten ab. Alte Spielstände beginnen mit dem, was gerade besteht. */
function syncAkte(state: GameState, age: number) {
  const akte = (life(state).krankenakte ??= []);
  const list = illnesses(state);
  const running = (e: AkteEintrag) => list.some((i) => i.id === e.id && i.sinceAge === e.von);
  for (const e of akte) if (e.bis === undefined && !running(e)) e.bis = age;
  for (const i of list) if (!akte.some((e) => e.id === i.id && e.von === i.sinceAge)) akte.push({ id: i.id, von: i.sinceAge });
}

/** Für das Lebensende: was überstanden wurde (mit Anzahl) und womit man bis zuletzt lebte. */
export function krankenbilanz(state: GameState, content: LifeContent) {
  const now = activeIllnesses(state, content);
  const past = new Map<string, number>();
  for (const e of life(state).krankenakte ?? []) {
    if (now.some((i) => i.id === e.id && i.sinceAge === e.von)) continue;
    past.set(e.id, (past.get(e.id) ?? 0) + 1);
  }
  return {
    ueberstanden: [...past].flatMap(([id, n]) => {
      const def = content.diseases.find((d) => d.id === id);
      return def && !def.folgeVon ? [{ def, n }] : [];
    }),
    chronisch: now.filter(istChronisch),
    offen: now.filter((i) => !istChronisch(i)),
  };
}

/**
 * Todesursache aus der Krankenakte: laufende Krankheiten und schwere Ereignisse der letzten zwei Jahre.
 * Mit 88 und älter zählen nur noch schwere, sonst stirbt niemand mehr einfach an Altersschwäche.
 */
export function deathCause(state: GameState, content: LifeContent): string | undefined {
  const { age } = state.character;
  const ids = [...illnesses(state).map((i) => i.id), ...(life(state).krankenakte ?? []).filter((e) => age - (e.bis ?? age) <= 2 && content.diseases.find((d) => d.id === e.id)?.duration).map((e) => e.id)];
  return content.diseases
    .filter((d) => d.tod && ids.includes(d.id) && (age < 88 || (d.todRang ?? 0) >= 5))
    .sort((a, b) => (b.todRang ?? 0) - (a.todRang ?? 0))[0]?.tod;
}

function riskFactor(state: GameState, content: LifeContent, def: DiseaseDef): number {
  const ch = state.character;
  const l = life(state);
  let f = 1;
  const active = new Map(illnesses(state).map((i) => [i.id, i.treated]));
  if (def.rueckfall && l.krankenakte?.some((e) => e.id === def.id && e.bis !== undefined)) f *= def.rueckfall;
  const stress = l.job ? jobDef(content, l.job.id)?.stress ?? 5 : 0;
  for (const [key, value] of Object.entries(def.risks ?? {})) {
    if (key === 'sectors') {
      const sector = l.job ? jobDef(content, l.job.id)?.sector : undefined;
      if (sector && (value as Record<string, number>)[sector]) f *= (value as Record<string, number>)[sector];
      continue;
    }
    const v = value as number;
    if (key === 'lowFitness' && ch.stats.fitness < 30) f *= v;
    else if (key === 'lowHappiness' && ch.stats.happiness < 30) f *= v;
    else if (key === 'lowSmarts' && ch.stats.smarts < 40) f *= v;
    else if (key === 'stress' && stress >= 7) f *= v;
    else if (key === 'arbeitslos' && ch.age >= 18 && !l.job && !l.stage && !l.retired) f *= v;
    else if (key === 'alkohol') f *= 1 + ((l.vars?.alkohol ?? 0) * v) / 10;
    else if (ch.flags.includes(key)) f *= v;
    // Gut eingestellt ist die Vorerkrankung nur noch halb so gefährlich.
    else if (active.has(key)) f *= active.get(key) ? 1 + (v - 1) / 2 : v;
  }
  return f;
}

export function diseaseChance(state: GameState, content: LifeContent, def: DiseaseDef, age: number): number {
  if (age < def.minAge || (def.maxAge !== undefined && age > def.maxAge)) return 0;
  if (def.gender && people(state).playerGender !== def.gender) return 0;
  if (def.needsJob && !life(state).job) return 0;
  const ageMul = def.ageFrom !== undefined && def.ageDouble ? Math.pow(2, Math.max(0, age - def.ageFrom) / def.ageDouble) : 1;
  return clamp(def.base * ageMul * riskFactor(state, content, def), 0, 0.5);
}

function applyDamage(state: GameState, def: DiseaseDef, scale: number, onset: boolean) {
  addStat(state, 'health', Math.round((onset ? def.onset : def.yearly ?? 0) * scale));
  if (def.happiness) addStat(state, 'happiness', Math.round(def.happiness * scale * (onset ? 1 : 0.4)));
  if (def.smarts) addStat(state, 'smarts', Math.round(def.smarts * scale));
  if (def.fitness) addStat(state, 'fitness', Math.round(def.fitness * scale));
}

/** Verlauf nach dem ersten Jahr: überstanden, geheilt, chronisch geworden oder ein Schub. true, wenn sie vorbei ist. */
function verlauf(state: GameState, rng: Rng, ill: Illness, def: DiseaseDef, age: number): boolean {
  if (def.manage) {
    const a = def.abklingen;
    if (a && age <= (a.bis ?? Infinity) && age >= (a.ab ?? 0) && rng.chance(a.chance)) {
      log(state, tr`${def.emoji} ${def.name}: seit Monaten keine Beschwerden mehr. Du bist es los.`, age);
      return true;
    }
  } else {
    // Vor dem Update begonnene Behandlungen zählen ab der Diagnose.
    const years = age - (ill.seitBehandlung ?? ill.sinceAge);
    const chance = ill.treated ? (def.treat?.success ?? 0) * (ill.chronisch ? 0.08 : 0.4) : ill.chronisch ? 0 : def.selbst ?? 0;
    if (chance > 0 && rng.chance(chance)) {
      addStat(state, 'health', 5);
      if (def.happiness) addStat(state, 'happiness', 5);
      log(state, ill.treated ? tr`${def.emoji} ${def.name}: Die Behandlung hat angeschlagen, du hast es überstanden.` : tr`${def.emoji} ${def.name}: von allein besser geworden. Du hast es überstanden.`, age);
      return true;
    }
    if (ill.treated && !ill.chronisch && years >= CHRONISCH_NACH) {
      ill.chronisch = true;
      log(state, tr`${def.emoji} ${def.name}: jetzt chronisch. Ganz weg geht es wohl nicht mehr, du lernst, damit zu leben.`, age);
    }
  }
  if (def.schub?.length && rng.chance(ill.treated ? 0.1 : 0.25)) {
    addStat(state, 'health', -rng.int(2, 4));
    addStat(state, 'happiness', -rng.int(2, 5));
    const job = life(state).job;
    if (job) job.performance = clamp(job.performance - rng.int(4, 10), 0, 100);
    log(state, tr`${def.emoji} ${def.name}: ${rng.pick(def.schub)}`, age);
  }
  return false;
}

/** Jährlich: neue Diagnosen, Verlauf bestehender Krankheiten, Tod durch Krankheit, Sucht-Folgen. */
export function yearHealth(state: GameState, content: LifeContent, rng: Rng, age: number) {
  syncAkte(state, age);
  healthYear(state, content, rng, age);
  syncAkte(state, age);
}

function healthYear(state: GameState, content: LifeContent, rng: Rng, age: number) {
  const ch = state.character;
  const l = life(state);
  const list = illnesses(state);

  // Wer rückwärts altert, hat als Kind einen alten Körper, für Krankheiten aber höchstens einen von 70.
  const body = Math.min(bodyAge(state, age), Math.max(age, 70));
  const gap = healthBaseline(body) - ch.stats.health;
  if (gap > 0) addStat(state, 'health', Math.round(gap * 0.15));

  for (const ill of [...list]) {
    const def = content.diseases.find((d) => d.id === ill.id);
    if (!def) continue;
    if (def.duration && age - ill.sinceAge >= def.duration) {
      l.illnesses = illnesses(state).filter((i) => i !== ill);
      const folge = def.folge && content.diseases.find((d) => d.id === def.folge!.id);
      if (!folge) continue;
      if (!illnesses(state).some((i) => i.id === folge.id) && rng.chance(def.folge!.chance * (ill.treated ? 0.5 : 1))) {
        illnesses(state).push({ id: folge.id, sinceAge: age, treated: false });
        applyDamage(state, folge, 1, true);
        log(state, tr`${folge.emoji} ${def.name} überlebt, aber etwas bleibt: ${folge.name}.`, age);
      } else log(state, tr`${def.emoji} ${def.name} überstanden. Du bist wieder auf den Beinen.`, age);
      continue;
    }
    if (verlauf(state, rng, ill, def, age)) {
      l.illnesses = illnesses(state).filter((i) => i !== ill);
      continue;
    }
    applyDamage(state, def, ill.treated ? 0.5 : 1, false);
    const fatal = (def.fatal ?? 0) * (ill.treated ? 1 / 3 : 1);
    if (fatal > 0 && !def.duration && rng.chance(fatal)) return void kill(ch, def.name);
  }

  for (const def of content.diseases) {
    if (def.folgeVon || illnesses(state).some((i) => i.id === def.id)) continue;
    if (!rng.chance(diseaseChance(state, content, def, body))) continue;
    illnesses(state).push({ id: def.id, sinceAge: age, treated: false });
    applyDamage(state, def, 1, true);
    log(state, tr`${def.emoji} Diagnose: ${def.name}.`, age);
    const fatal = def.duration ? (def.fatal ?? 0) * (body >= (def.fatalAge ?? 0) ? 1 : 0.1) : 0;
    if (fatal > 0 && rng.chance(fatal)) return void kill(ch, def.name);
  }

  // Sucht und Lebensstil
  const vars = (l.vars ??= {});
  if (hasFlag(state, 'raucher')) {
    addStat(state, 'health', -1);
    addStat(state, 'fitness', -1);
  }
  if ((vars.alkohol ?? 0) >= 4) addStat(state, 'health', -rng.int(1, 3));
  if ((vars.sucht ?? 0) >= 3) {
    addStat(state, 'health', -rng.int(2, 5));
    if (rng.chance(0.03 * (vars.sucht ?? 0))) return void kill(ch, tr`Überdosis`);
  }
  if (hasFlag(state, 'raucher') && rng.chance(0.03)) {
    setFlag(state, 'raucher', false);
    log(state, tr`Du hast es geschafft, mit dem Rauchen aufzuhören.`, age);
  }
}

/** Kurzer Stand für die Anzeige, z. B. „Chronisch, gut eingestellt“. */
export function illnessStatus(state: GameState, i: Illness & { def: DiseaseDef }): string {
  if (istChronisch(i)) return i.treated ? tr`Chronisch, gut eingestellt` : tr`Chronisch, unbehandelt`;
  if (!i.treated) return i.def.duration ? tr`Akut` : tr`Unbehandelt`;
  if (i.def.duration) return tr`Auf dem Weg der Besserung`;
  const years = state.character.age - (i.seitBehandlung ?? i.sinceAge);
  return years > 1 ? tr`In Behandlung seit ${years} Jahren` : tr`In Behandlung`;
}

export function treatmentCost(state: GameState, base: number): number {
  const factor = world.countryId(state) === 'US' ? 12 : 1;
  // Privatarzt (advisors.ts) erkennt Krankheiten früher, die Behandlung wird günstiger.
  return world.localPrice(state, base * factor * costFactor(state, 'behandlung'));
}

export function treat(state: GameState, content: LifeContent, illnessId: string): { state: GameState; success: boolean; text: string } {
  const ill = illnesses(state).find((i) => i.id === illnessId);
  const def = content.diseases.find((d) => d.id === illnessId);
  if (!ill || !def) throw new Error('Diese Krankheit hast du nicht.');
  if (!def.treat) return { state, success: false, text: tr`Dagegen gibt es keine wirksame Behandlung.` };
  if (ill.treated && (def.manage || def.duration)) return { state, success: false, text: tr`Du bist schon in Behandlung.` };
  const slot = `behandlung:${illnessId}`;
  if (life(state).actionsThisYear.includes(slot)) return { state, success: false, text: tr`Dieses Jahr schon versucht.` };
  const cost = treatmentCost(state, def.treat.cost);
  if (state.character.money < cost) return { state, success: false, text: tr`Die Behandlung kostet ${formatMoney(cost, state)}. Das hast du nicht.` };
  const next = clone(state);
  life(next).actionsThisYear.push(slot);
  next.character.money -= cost;
  const ok = withRng(next, (rng) => rng.chance(def.treat!.success));
  const n = illnesses(next).find((i) => i.id === illnessId)!;
  let text: string;
  if (!ok && (def.manage || def.duration)) text = tr`${def.treat.label} hat leider nicht angeschlagen.`;
  else if (!ok) {
    // Nicht sofort geheilt: Die Behandlung läuft weiter und kann in den nächsten Jahren noch anschlagen (verlauf).
    if (!n.treated) n.seitBehandlung = next.character.age;
    n.treated = true;
    text = tr`${def.treat.label}: noch keine Heilung bei ${def.name}. Die Behandlung läuft weiter.`;
  } else if (def.manage) {
    n.treated = true;
    text = tr`${def.treat.label}: ${def.name} ist jetzt gut eingestellt.`;
  } else if (def.duration) {
    n.treated = true;
    text = tr`${def.treat.label} schlägt an. Du erholst dich gut.`;
  } else {
    life(next).illnesses = illnesses(next).filter((i) => i.id !== illnessId);
    addStat(next, 'health', 8);
    text = tr`${def.treat.label} war erfolgreich. ${def.name} ist geheilt.`;
  }
  log(next, text);
  return { state: next, success: ok, text };
}

/** Lebensstil-Aktionen rund um Gesundheit (je einmal pro Jahr). */
export const HEALTH_ACTIONS = [
  { id: 'rauchstopp', label: tr`Mit dem Rauchen aufhören`, emoji: '🚭', needsFlag: 'raucher' },
  { id: 'entzug', label: tr`Entzugsklinik`, emoji: '🏥', needsVar: 'sucht', cost: 3000 },
  { id: 'weniger_trinken', label: tr`Weniger trinken`, emoji: '🚱', needsVar: 'alkohol' },
  { id: 'therapie', label: tr`Psychotherapie`, emoji: '🛋️', cost: 600, minAge: 14 },
  { id: 'checkup', label: tr`Vorsorgeuntersuchung`, emoji: '🩺', cost: 50, minAge: 18 },
] as const;

export function healthActions(state: GameState) {
  const l = life(state);
  return HEALTH_ACTIONS.filter((a) => {
    if ('needsFlag' in a && !hasFlag(state, a.needsFlag)) return false;
    if ('needsVar' in a && (l.vars?.[a.needsVar] ?? 0) < 1) return false;
    if ('minAge' in a && state.character.age < a.minAge) return false;
    return true;
  }).map((a) => ({ ...a, cost: 'cost' in a ? treatmentCost(state, a.cost) : 0, used: l.actionsThisYear.includes(`gesund:${a.id}`) }));
}

export function doHealthAction(state: GameState, content: LifeContent, id: string): { state: GameState; success: boolean; text: string } {
  const action = healthActions(state).find((a) => a.id === id);
  if (!action) throw new Error('Diese Aktion gibt es gerade nicht.');
  if (action.used) return { state, success: false, text: tr`Dieses Jahr schon gemacht.` };
  if (state.character.money < action.cost) return { state, success: false, text: tr`Dafür reicht dein Geld nicht.` };
  const next = clone(state);
  const l = life(next);
  l.actionsThisYear.push(`gesund:${id}`);
  next.character.money -= action.cost;
  const vars = (l.vars ??= {});
  const res = withRng(next, (rng): { success: boolean; text: string } => {
    switch (id) {
      case 'rauchstopp':
        if (rng.chance(0.3)) {
          setFlag(next, 'raucher', false);
          addStat(next, 'health', 3);
          return { success: true, text: tr`Rauchfrei! Deine Lunge dankt es dir.` };
        }
        return { success: false, text: tr`Nach drei Wochen hast du wieder angefangen.` };
      case 'entzug':
        if (rng.chance(0.55)) {
          vars.sucht = 0;
          addStat(next, 'happiness', 5);
          return { success: true, text: tr`Die Entzugsklinik war hart, aber du bist clean.` };
        }
        vars.sucht = Math.max(0, (vars.sucht ?? 0) - 1);
        return { success: false, text: tr`Du brichst den Entzug ab.` };
      case 'weniger_trinken':
        vars.alkohol = Math.max(0, (vars.alkohol ?? 0) - rng.int(1, 2));
        return { success: true, text: tr`Du trinkst bewusst weniger.` };
      case 'therapie': {
        addStat(next, 'happiness', rng.int(4, 10));
        const dep = illnesses(next).find((i) => i.id === 'depression' || i.id === 'burnout');
        if (dep && rng.chance(0.4)) {
          l.illnesses = illnesses(next).filter((i) => i !== dep);
          return { success: true, text: tr`Die Therapie hilft dir aus dem Tief.` };
        }
        if (hasFlag(next, 'spielsucht') && rng.chance(0.4)) {
          setFlag(next, 'spielsucht', false);
          vars.spiel = 0;
          return { success: true, text: tr`In der Therapie lernst du, mit dem Spielen aufzuhören.` };
        }
        return { success: true, text: tr`Die Gespräche tun dir gut.` };
      }
      case 'checkup': {
        // Früh erkannt: eine unbehandelte Krankheit gilt als behandelt (halber Schaden, weniger Risiko).
        const ill = activeIllnesses(next, content).find((i) => !i.treated && i.def.treat);
        if (ill) {
          Object.assign(illnesses(next).find((i) => i.id === ill.id)!, { treated: true, seitBehandlung: next.character.age });
          return { success: true, text: tr`Früh erkannt: ${ill.def.name}. Die Behandlung beginnt sofort.` };
        }
        addStat(next, 'health', 1);
        return { success: true, text: tr`Alles in Ordnung.` };
      }
      default:
        throw new Error(`Unbekannte Aktion "${id}".`);
    }
  });
  log(next, res.text);
  return { state: next, ...res };
}
