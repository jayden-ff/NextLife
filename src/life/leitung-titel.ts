import type { GameState } from '../core';
import raw from '../content/de/leitung.json';
import { localize } from '../i18n';
import { genderTitle } from './gender';
import type { JobDef, LifeData } from './types';

/*
 * Titel und Stufen über der letzten Karrierestufe (leitung.ts). Eigene Datei ohne Bezug auf career.ts, damit Gehalt und
 * Angebote dort die Stufe kennen, ohne einen Kreisimport zu bauen. Daten: content/de/leitung.json.
 */

export interface Lage { id: string; emoji: string; name: string; text: string; koennen: number; laune: number; chance: number; ruf: number }
export interface ProjektDef { id: string; emoji: string; name: string; sectors?: string[]; jahre: number; schwer: number; gut: string; mittel: string; flop: string }
interface Daten { titel: { id: string; jobs: string[]; sectors: string[]; stufen: string[] }[]; lagen: Lage[]; projekte: ProjektDef[]; macken: string[] }

export const LEITUNG = localize(raw) as unknown as Daten;
export const MAX_STUFE = 3;
/** Je Stufe über der Karrierespitze zahlt der Arbeitgeber so viel mehr. */
export const STUFEN_PLUS = 0.08;

/** Berufe, in denen man ganz oben kein Team führt. */
const SOLO = new Set(['pflegehilfe', 'zivildienst', 'raumfahrt', 'tv_experte', 'journal_frei', 'erwachsenenbildung']);

/** Führt diese Stufe ein Team? Letzte Stufe normaler Berufe, keine Talentberufe. */
export function istLeitung(job: JobDef | undefined, level: number): boolean {
  if (!job || job.talent || SOLO.has(job.id) || level < job.levels.length - 1) return false;
  return job.levels.length >= 3 || job.levels[level].salary >= 60_000;
}

/** Titel für Stufe 1 bis 3 über der Karrierespitze, passend zu Beruf oder Branche. */
export function stufenTitel(job: JobDef, stufe: number, gender: Parameters<typeof genderTitle>[1]): string {
  const row = LEITUNG.titel.find((t) => t.jobs.includes(job.id)) ?? LEITUNG.titel.find((t) => t.sectors.includes(job.sector)) ?? LEITUNG.titel[0];
  return genderTitle(row.stufen[Math.min(stufe, MAX_STUFE) - 1], gender);
}

/** Stufe, die beim Wechsel in diese Stelle erhalten bleibt: nur ganz oben und in derselben Branche. */
export function mitgenommeneStufe(state: GameState, job: JobDef, level: number): number {
  const l = state.extra.life as LifeData | undefined;
  const d = l?.leitung;
  return l?.job && d && d.jobId === l.job.id && d.jobSeit === l.job.sinceAge && istLeitung(job, level) && d.sector === job.sector ? d.stufe : 0;
}

export const stufenFaktor = (stufe: number) => 1 + STUFEN_PLUS * stufe;

/** Was dich beim neuen Arbeitgeber erwartet, fest je Angebot. „aufstieg“ gibt es nur intern. */
export function lageFuer(zahl: number): string {
  const fremd = LEITUNG.lagen.filter((x) => x.id !== 'aufstieg');
  return fremd[zahl % fremd.length].id;
}
export const lageOf = (id: string): Lage => LEITUNG.lagen.find((x) => x.id === id) ?? LEITUNG.lagen[0];
