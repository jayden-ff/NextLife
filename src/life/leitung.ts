import { inRange, Rng, clampStat, type GameState, type Range } from '../core';
import { tr } from '../i18n';
import type { ActionResult } from './career';
import { hire, jobDef, switchCeiling } from './career';
import { ownCareer, registerCareerStep, registerIncome, registerTextWords, registerYearHook } from './hooks';
import { istLeitung, lageFuer, lageOf, LEITUNG, MAX_STUFE, STUFEN_PLUS, stufenTitel, type Lage, type ProjektDef } from './leitung-titel';
import { freeFirstNames, localNames, playerGender } from './people';
import { registerLifeCondition, registerLifeEffect } from './rules';
import type { CurrentJob, LifeContent, LifeData } from './types';
import { addStat, clamp, clone, formatMoney, hash, jahre, life, log, useYearlySlot } from './util';
import { world } from './world';

/*
 * Leitung: Was nach der letzten Beförderung kommt. Wer in einem normalen Beruf ganz oben steht, führt ein Team mit drei
 * Schlüsselleuten, stemmt Projekte über ein bis drei Jahre, sammelt Ansehen in der Branche und kann drei weitere Stufen
 * erreichen. Bei jedem Arbeitgeberwechsel wartet eine andere Lage (Sanierungsfall, Goldgrube …) und ein neues Team.
 * Daten: content/de/leitung.json und events-leitung.json (Gewicht 0, eingeplant von planen). Regeln in docs/karriere.md.
 * Alles würfelt mit einem eigenen Rng aus Seed und Alter.
 */

export interface TeamMitglied { id: string; name: string; macke: string; koennen: number; laune: number }
export interface LaufendesProjekt { id: string; seit: number; bis: number; stand: number; sicher?: boolean }
export interface LeitungData {
  /** Stelle, zu der dieser Stand gehört. Passt er nicht mehr, gilt er nicht. */
  jobId: string;
  jobSeit: number;
  sector: string;
  seit: number;
  lage: string;
  team: TeamMitglied[];
  /** Ansehen in der Branche, 0 bis 100. Bleibt beim Wechsel erhalten. */
  ruf: number;
  /** Stufen über der Karrierespitze, 0 bis 3. */
  stufe: number;
  stufeSeit: number;
  /** Gelungene Projekte seit der letzten Stufe. */
  erfolge: number;
  projekt?: LaufendesProjekt;
  fertig: { id: string; age: number; note: 'gut' | 'mittel' | 'flop' }[];
  /** Prämie, die mit dem nächsten Jahresgehalt kommt. */
  bonus?: number;
  letztes?: number;
  /** Wen die laufende Ereignisantwort meint: Nach „{talent} geht“ soll im Text nicht schon der Ersatz stehen. */
  gemeint?: { age: number; worte: Record<string, string> };
  zaehler: number;
}

const peek = (s: GameState) => s.extra.life as LifeData | undefined;
const passt = (d: LeitungData | undefined, job: CurrentJob | null | undefined): d is LeitungData => !!d && !!job && d.jobId === job.id && d.jobSeit === job.sinceAge;

/** Laufende Leitung oder undefined (kein Job, nicht oben, Haft, Rente). */
export function leitungOf(state: GameState): LeitungData | undefined {
  const l = peek(state);
  return l && passt(l.leitung, l.job) && !l.retired ? l.leitung : undefined;
}

const schnitt = (d: LeitungData, key: 'koennen' | 'laune') => d.team.reduce((sum, m) => sum + m[key], 0) / Math.max(1, d.team.length);
const bester = (d: LeitungData) => [...d.team].sort((a, b) => b.koennen - a.koennen)[0];
const schlechtester = (d: LeitungData) => [...d.team].sort((a, b) => a.laune + a.koennen / 2 - (b.laune + b.koennen / 2)).find((m) => m !== bester(d)) ?? d.team[0];

function neuesMitglied(state: GameState, content: LifeContent, d: LeitungData, rng: Rng): TeamMitglied {
  const names = localNames(state);
  const pool = rng.chance(0.5) ? names?.female ?? content.names.firstNames.female : names?.male ?? content.names.firstNames.male;
  const free = freeFirstNames(state, pool).filter((n) => !d.team.some((m) => m.name === n));
  const macken = LEITUNG.macken.filter((m) => !d.team.some((x) => x.macke === m));
  const lage = lageOf(d.lage);
  return { id: `t${d.zaehler++}`, name: rng.pick(free.length ? free : pool), macke: rng.pick(macken), koennen: clampStat(rng.int(35, 70) + lage.koennen), laune: clampStat(rng.int(45, 70) + lage.laune) };
}

/** Nach Einstellung oder Beförderung: Team und Lage anlegen, falls die Stelle ganz oben ist. */
function antreten(state: GameState, content: LifeContent, wie: 'neu' | 'intern', stufe: number, age = state.character.age) {
  const l = life(state);
  const job = l.job;
  if (!job || ownCareer(job.id)) return;
  const def = jobDef(content, job.id);
  const alt: LeitungData | undefined = l.leitung;
  if (!def || !istLeitung(def, job.level ?? 0) || (alt && alt.jobId === job.id && alt.jobSeit === job.sinceAge)) return;
  const rng = new Rng(hash(`${state.seed}:leitung:${job.id}:${job.sinceAge}:${job.employerId ?? ''}`));
  const d: LeitungData = {
    jobId: job.id, jobSeit: job.sinceAge, sector: def.sector, seit: age,
    lage: wie === 'intern' ? 'aufstieg' : lageFuer(hash(`${state.seed}:${job.id}:${job.employerId ?? ''}`)),
    team: [], ruf: alt ? Math.round(alt.sector === def.sector ? alt.ruf : alt.ruf * 0.4) : 20,
    stufe, stufeSeit: age, erfolge: 0, fertig: alt?.fertig ?? [], bonus: alt?.bonus, zaehler: 0,
  };
  for (let i = 0; i < 3; i++) d.team.push(neuesMitglied(state, content, d, rng));
  l.leitung = d;
  const lage = lageOf(d.lage);
  const namen = d.team.map((m) => m.name);
  log(state, tr`${lage.emoji} ${lage.name}: ${lage.text} In deinem Team: ${namen[0]}, ${namen[1]} und ${namen[2]}.`, age);
  if (wie === 'neu') {
    state.scheduled = (state.scheduled ?? []).filter((x) => !x.eventId.startsWith('leit_'));
    state.scheduled.push({ eventId: 'leit_start', atAge: age + 1 });
    d.letztes = age + 1;
  }
}
registerCareerStep((state, content, wie, stufe) => {
  const l = life(state);
  antreten(state, content, wie, stufe);
  if (stufe > 0 && l.job) l.job.title = stufenTitel(jobDef(content, l.job.id)!, stufe, playerGender(state));
});

/** Lage bei einem Angebot, damit man vor dem Wechsel weiß, worauf man sich einlässt. */
export function angebotsLage(state: GameState, content: LifeContent, o: { jobId: string; level: number; employerId?: string }): Lage | undefined {
  const def = jobDef(content, o.jobId);
  return istLeitung(def, o.level) ? lageOf(lageFuer(hash(`${state.seed}:${o.jobId}:${o.employerId ?? ''}`))) : undefined;
}

// ---------------------------------------------------------------------------
// Projekte

export const projektDef = (id: string): ProjektDef | undefined => LEITUNG.projekte.find((p) => p.id === id);

/** Chance auf einen vollen Erfolg, aus Team, eigener Leistung, Lage und Vorarbeit. */
export function projektChance(state: GameState, id: string, stand = 0): number {
  const l = life(state);
  const d = l.leitung;
  const p = projektDef(id);
  if (!d || !p) return 0;
  return clamp(0.62 + (schnitt(d, 'koennen') - 50) / 130 + (schnitt(d, 'laune') - 50) / 220 + ((l.job?.performance ?? 50) - 50) / 200 + stand / 100 + lageOf(d.lage).chance - p.schwer * 0.13, 0.08, 0.92);
}
/** Prämie in Prozent des Jahresgehalts. */
export const projektBonus = (p: ProjektDef) => p.schwer * 3 + p.jahre;

/** Drei Vorhaben, fest für dieses Lebensjahr, noch nie gemachte zuerst. */
export function projektAuswahl(state: GameState): ProjektDef[] {
  const d = leitungOf(state);
  if (!d || d.projekt) return [];
  const rng = new Rng(hash(`${state.seed}:vorhaben:${state.character.age}`));
  const oft = (p: ProjektDef) => d.fertig.filter((f) => f.id === p.id).length;
  return LEITUNG.projekte.filter((p) => !p.sectors || p.sectors.includes(d.sector))
    .map((p) => ({ p, w: oft(p) * 10 + rng.next() })).sort((a, b) => a.w - b.w).slice(0, 3).map((x) => x.p);
}

function starten(state: GameState, d: LeitungData, id: string): boolean {
  const p = projektDef(id);
  if (!p || d.projekt) return false;
  const age = state.character.age;
  d.projekt = { id, seit: age, bis: age + p.jahre, stand: 0 };
  return true;
}

function abschliessen(state: GameState, d: LeitungData, rng: Rng, age: number) {
  const l = life(state);
  const lauf = d.projekt!;
  const p = projektDef(lauf.id);
  d.projekt = undefined;
  if (!p || !l.job) return;
  const chance = projektChance(state, p.id, lauf.stand);
  const wurf = rng.next();
  const note = wurf < chance ? 'gut' : lauf.sicher || wurf < chance + (1 - chance) * 0.5 ? 'mittel' : 'flop';
  d.fertig.push({ id: p.id, age, note });
  const mal = 1 + lageOf(d.lage).ruf;
  const anteil = (note === 'gut' ? projektBonus(p) : note === 'mittel' ? projektBonus(p) / 4 : 0) * (lauf.sicher ? 0.5 : 1);
  if (note === 'gut') d.erfolge += 1;
  d.ruf = clampStat(d.ruf + (note === 'gut' ? (7 + 4 * p.schwer) * mal : note === 'mittel' ? 2 : -4 - 2 * p.schwer));
  l.job.performance = clampStat(l.job.performance + (note === 'gut' ? 8 : note === 'mittel' ? 1 : -9));
  addStat(state, 'happiness', note === 'gut' ? 6 : note === 'mittel' ? 1 : -5);
  for (const m of d.team) m.laune = clampStat(m.laune + (note === 'gut' ? 10 : note === 'mittel' ? 0 : -10));
  const bonus = Math.round((l.job.salary * anteil) / 100);
  if (bonus > 0) d.bonus = (d.bonus ?? 0) + bonus;
  const text = note === 'gut' ? p.gut : note === 'mittel' ? p.mittel : p.flop;
  log(state, tr`${p.emoji} ${p.name}: ${text}${bonus > 0 ? tr` Die Prämie von ${formatMoney(bonus, state)} (brutto) kommt mit dem nächsten Gehalt.` : ''}`, age);
}

registerIncome((state) => {
  const d = peek(state)?.leitung;
  const sum = d?.bonus ?? 0;
  if (d) d.bonus = undefined;
  return sum;
});

// ---------------------------------------------------------------------------
// Weitere Stufen

export interface StufenStand { titel?: string; ok: boolean; grund?: string }
/** Was zur nächsten Stufe fehlt. Ohne titel ist man ganz oben. */
export function naechsteStufe(state: GameState, content: LifeContent, age = state.character.age): StufenStand {
  const d = leitungOf(state);
  const def = d && jobDef(content, d.jobId);
  if (!d || !def || d.stufe >= MAX_STUFE) return { ok: false };
  const titel = stufenTitel(def, d.stufe + 1, playerGender(state));
  const ruf = 35 + 15 * d.stufe;
  if (d.erfolge < 2) return { titel, ok: false, grund: d.erfolge === 1 ? tr`noch ein gelungenes Projekt` : tr`noch zwei gelungene Projekte` };
  if (d.ruf < ruf) return { titel, ok: false, grund: tr`Ansehen ${Math.round(d.ruf)} von ${ruf}` };
  const warten = d.stufeSeit + 3 - age;
  if (warten > 0) return { titel, ok: false, grund: tr`noch ${jahre(warten)} auf dieser Stufe` };
  return { titel, ok: true };
}

function aufsteigen(state: GameState, content: LifeContent) {
  const d = leitungOf(state);
  const job = life(state).job;
  if (!d || !job || d.stufe >= MAX_STUFE) return;
  const vorher = 1 + STUFEN_PLUS * d.stufe;
  d.stufe += 1;
  d.stufeSeit = state.character.age;
  d.erfolge = 0;
  const mal = (1 + STUFEN_PLUS * d.stufe) / vorher;
  job.salary = Math.round(job.salary * mal);
  job.maxSalary = Math.max(job.salary, Math.round((job.maxSalary ?? job.salary) * mal));
  const alt = job.title;
  job.title = stufenTitel(jobDef(content, job.id)!, d.stufe, playerGender(state));
  (job.steps ??= [{ title: alt, fromAge: job.sinceAge, salary: job.salary }]).push({ title: job.title, fromAge: state.character.age, salary: job.salary });
  addStat(state, 'happiness', 8);
  log(state, tr`🪜 Noch eine Stufe höher: ${job.title} (${formatMoney(job.salary, state)} im Jahr).`);
}

// ---------------------------------------------------------------------------
// Jahreslauf

const PROJEKT_FRAGEN = ['leit_projekt_a', 'leit_projekt_b', 'leit_projekt_c'];
const MITTENDRIN = ['leit_budget', 'leit_panne', 'leit_termin'];
const ALLTAG = ['leit_abwerbung', 'leit_streit', 'leit_sorge', 'leit_idee', 'leit_sparen', 'leit_rivale', 'leit_rede'];
const SPAET = ['leit_nachfolge', 'leit_kuerzer'];

/** Etwa jedes zweite Jahr eine Entscheidung als Leitung. Noch nie Erlebtes zuerst, dieselbe Frage frühestens nach zwölf Jahren. */
function planen(state: GameState, content: LifeContent, d: LeitungData, rng: Rng, age: number) {
  if (state.scheduled?.some((x) => x.atAge <= age || x.eventId.startsWith('leit_'))) return;
  const gap = age - (d.letztes ?? d.seit);
  if (gap < 1 || !rng.chance(gap === 1 ? 0.3 : gap === 2 ? 0.65 : 0.9)) return;
  const frei = (ids: string[], pause: number) => ids.filter((id) => age - (state.eventAges?.[id] ?? -99) >= pause)
    .sort((a, b) => (state.eventAges?.[a] ?? -1) - (state.eventAges?.[b] ?? -1));
  let id: string | undefined;
  if (naechsteStufe(state, content, age).ok && age - (state.eventAges?.leit_aufstieg ?? -99) >= 3) id = 'leit_aufstieg';
  else if (!d.projekt && age <= 64 && rng.chance(0.65)) id = frei(PROJEKT_FRAGEN, 4)[0];
  else {
    const pool = [...(d.projekt ? frei(MITTENDRIN, 12) : []), ...frei(ALLTAG, 12).filter((x) => x !== 'leit_rede' || d.ruf >= 50), ...(age >= 56 ? frei(SPAET, 99) : [])];
    const neu = pool.filter((x) => state.eventAges?.[x] === undefined);
    if (pool.length) id = rng.pick(neu.length ? neu : pool);
  }
  if (!id) return;
  (state.scheduled ??= []).push({ eventId: id, atAge: age });
  d.letztes = age;
}

registerYearHook((state, content, _rng, age) => {
  const l = life(state);
  if (!l.job || l.retired || state.character.flags.includes('inHaft')) return;
  // Alte Spielstände: Wer schon oben ist, bekommt sein Team beim nächsten Geburtstag.
  if (!passt(l.leitung, l.job)) antreten(state, content, 'intern', 0, age);
  const d = leitungOf(state);
  if (!d) return;
  const rng = new Rng(hash(`${state.seed}:leitung:${age}`));
  for (const m of [...d.team]) {
    m.laune = clampStat(m.laune + (55 - m.laune) * 0.12 + rng.int(-5, 5));
    m.koennen = clampStat(m.koennen + rng.int(0, 2));
    if (m.laune < 22 && rng.chance(0.35)) {
      const neu = ersetzen(state, content, d, m.id, rng);
      log(state, tr`📦 ${m.name} kündigt mit einer Mail ohne Anrede. Auf dem Platz sitzt jetzt ${neu.name}.`, age);
    } else if (m.koennen >= 88 && rng.chance(0.2)) {
      const neu = ersetzen(state, content, d, m.id, rng);
      d.ruf = clampStat(d.ruf + 6);
      log(state, tr`🌟 ${m.name} übernimmt anderswo die Leitung und nennt dich in der Antrittsrede. Neu im Team: ${neu.name}.`, age);
    }
  }
  if (d.projekt && age >= d.projekt.bis) abschliessen(state, d, rng, age);
  planen(state, content, d, rng, age);
});

function ersetzen(state: GameState, content: LifeContent, d: LeitungData, id: string, rng: Rng): TeamMitglied {
  const neu = neuesMitglied(state, content, d, rng);
  d.team = d.team.map((m) => (m.id === id ? neu : m));
  return neu;
}

// ---------------------------------------------------------------------------
// Aktionen (Thema Karriere)

function aktion(state: GameState, slot: string, fn: (s: GameState, d: LeitungData, rng: Rng) => string): ActionResult {
  const next = clone(state);
  const d = leitungOf(next);
  if (!d) return { state, success: false, text: tr`Gerade führst du kein Team.` };
  if (!useYearlySlot(next, `leitung:${slot}`)) return { state, success: false, text: tr`Dieses Jahr schon gemacht.` };
  const text = fn(next, d, new Rng(hash(`${state.seed}:${slot}:${state.character.age}`)));
  log(next, text);
  return { state: next, success: true, text };
}

export const projektStarten = (state: GameState, id: string): ActionResult => aktion(state, 'start', (s, d) => {
  if (!projektAuswahl(s).some((p) => p.id === id) || !starten(s, d, id)) return tr`Daraus wird gerade nichts.`;
  const p = projektDef(id)!;
  return tr`${p.emoji} Du startest ein Projekt: ${p.name}. Dauer: ${jahre(p.jahre)}.`;
});

export const vollgas = (state: GameState): ActionResult => aktion(state, 'projekt', (s, d, rng) => {
  if (d.projekt) d.projekt.stand += 10;
  for (const m of d.team) m.laune = clampStat(m.laune - rng.int(4, 9));
  addStat(s, 'happiness', -2);
  return tr`🔥 Ihr arbeitet am Projekt, bis der Pizzabote eure Vornamen kennt.`;
});

export const absichern = (state: GameState): ActionResult => aktion(state, 'projekt', (_s, d) => {
  if (d.projekt) { d.projekt.sicher = true; d.projekt.stand += 3; }
  return tr`🛟 Du baust einen Plan B ein. Ein Reinfall ist ausgeschlossen, dafür halbiert sich die Prämie.`;
});

export const teamabendKosten = (state: GameState) => world.localPrice(state, 180);
export function teamabend(state: GameState): ActionResult {
  if (state.character.money < teamabendKosten(state)) return { state, success: false, text: tr`Dafür fehlt dir gerade das Geld.` };
  return aktion(state, 'abend', (s, d, rng) => {
    s.character.money -= teamabendKosten(s);
    for (const m of d.team) m.laune = clampStat(m.laune + rng.int(6, 11));
    return rng.pick([
      tr`🍕 Teamabend: ${d.team[0].name} gewinnt beim Kegeln und erwähnt es bis März.`,
      tr`🍕 Teamabend: ${d.team[1].name} singt. Danach duzt sich die ganze Etage.`,
      tr`🍕 Teamabend: Ihr redet fünf Stunden lang kein Wort über die Arbeit. Fast kein Wort.`,
    ]);
  });
}

export const foerdern = (state: GameState, id: string): ActionResult => aktion(state, 'person', (_s, d, rng) => {
  const m = d.team.find((x) => x.id === id) ?? d.team[0];
  m.koennen = clampStat(m.koennen + rng.int(7, 12));
  m.laune = clampStat(m.laune + rng.int(5, 9));
  return tr`🌱 Du nimmst dir Zeit für ${m.name}. Man merkt es schon nach wenigen Wochen.`;
});

export const trennen = (state: GameState, content: LifeContent, id: string): ActionResult => aktion(state, 'person', (s, d, rng) => {
  const m = d.team.find((x) => x.id === id) ?? d.team[0];
  const neu = ersetzen(s, content, d, m.id, rng);
  for (const x of d.team) if (x !== neu) x.laune = clampStat(x.laune - 7);
  addStat(s, 'happiness', -2);
  return tr`📦 Du trennst dich von ${m.name}. Neu im Team: ${neu.name}. Der Rest sitzt jetzt auffallend gerade.`;
});

// ---------------------------------------------------------------------------
// Ereignisse

const worte = (d: LeitungData): Record<string, string> => ({
  talent: bester(d).name, sorge: schlechtester(d).name,
  vorhaben: (d.projekt && projektDef(d.projekt.id)?.name) ?? '', lagetext: lageOf(d.lage).text,
});
const merken = (s: GameState, d: LeitungData) => { d.gemeint = { age: s.character.age, worte: worte(d) }; };

interface LeitungBedingung { projekt?: boolean; lage?: string | string[]; ruf?: Range; stufe?: Range; bereit?: boolean }
registerLifeCondition('leitung', (s, v) => {
  const d = leitungOf(s);
  if (typeof v === 'boolean') return !!d === v;
  if (!d) return false;
  const c = v as LeitungBedingung;
  return (c.projekt === undefined || !!d.projekt === c.projekt)
    && (!c.lage || ([] as string[]).concat(c.lage).includes(d.lage))
    && (!c.ruf || inRange(d.ruf, c.ruf))
    && (!c.stufe || inRange(d.stufe, c.stufe));
});

interface LeitungWirkung { projekt?: string; stand?: number; laune?: number; koennen?: number; ruf?: number; talent?: number; sorge?: number; geht?: 'talent' | 'sorge'; abbruch?: boolean; aufstieg?: boolean }
registerLifeEffect('leitung', (content) => (s, v, rng) => {
  const d = leitungOf(s);
  if (!d) return;
  const e = v as LeitungWirkung;
  const talent = bester(d);
  const sorge = schlechtester(d);
  merken(s, d);
  if (e.projekt) starten(s, d, e.projekt);
  if (e.stand && d.projekt) d.projekt.stand += e.stand;
  if (e.abbruch) d.projekt = undefined;
  if (e.ruf) d.ruf = clampStat(d.ruf + e.ruf);
  for (const m of d.team) {
    if (e.laune) m.laune = clampStat(m.laune + e.laune);
    if (e.koennen) m.koennen = clampStat(m.koennen + e.koennen);
  }
  if (e.talent) talent.laune = clampStat(talent.laune + e.talent);
  if (e.sorge) { sorge.laune = clampStat(sorge.laune + e.sorge); sorge.koennen = clampStat(sorge.koennen + e.sorge / 2); }
  if (e.geht) ersetzen(s, content, d, (e.geht === 'talent' ? talent : sorge).id, rng);
  if (e.aufstieg) aufsteigen(s, content);
});

/** Sofort zu einem anderen Arbeitgeber derselben Branche, gleicher Beruf und gleiche Stufe. Wert: Gehalt in Prozent dazu. */
registerLifeEffect('wechsel', (content) => (s, v, rng) => {
  const l = life(s);
  const def = l.job && jobDef(content, l.job.id);
  if (!l.job || !def || ownCareer(l.job.id)) return;
  const vorher = leitungOf(s);
  if (vorher && vorher.gemeint?.age !== s.character.age) merken(s, vorher);
  const level = l.job.level ?? 0;
  const passend = content.employers.filter((e) => e.sector === def.sector && e.id !== l.job!.employerId && (!e.jobs || e.jobs.includes(def.id)));
  const wunsch = l.job.salary * (1 + Number(v) / 100);
  const deckel = Math.max(l.job.maxSalary ?? 0, switchCeiling(s, def, level));
  hire(s, content, def, level, passend.length ? rng.pick(passend) : undefined, 1, Math.max(l.job.salary, Math.min(wunsch, deckel)));
  const neu = leitungOf(s);
  if (neu && vorher) neu.gemeint = vorher.gemeint;
});

registerTextWords((state): Record<string, string> => {
  const d = leitungOf(state);
  if (!d) return {};
  return d.gemeint?.age === state.character.age ? d.gemeint.worte : worte(d);
});
