/* Lebenslauf durchsuchen, filtern und als Text ausgeben. Reine Anzeige, ändert nichts am Spielstand. */
import type { GameState, LogEntry } from '../core';
import { catalog } from '../content';
import { APP_NAME } from '../app/brand';
import { jahr } from '../life';
import { tr } from '../i18n';
import { genannt } from './buehne/AntwortBild';
import { entryParts } from './components/life/Story';

export type FilterId = 'alles' | 'besonderes' | 'menschen' | 'arbeit' | 'geld' | 'gesundheit' | 'hobbys' | 'recht' | 'erfolge';

export const FILTER: readonly { id: FilterId; label: string }[] = [
  { id: 'alles', label: tr`Alles` },
  { id: 'besonderes', label: tr`Ohne Alltag` },
  { id: 'menschen', label: tr`Menschen` },
  { id: 'arbeit', label: tr`Schule und Arbeit` },
  { id: 'geld', label: tr`Geld` },
  { id: 'gesundheit', label: tr`Gesundheit` },
  { id: 'hobbys', label: tr`Hobbys` },
  { id: 'recht', label: tr`Recht und Haft` },
  { id: 'erfolge', label: tr`Erfolge` },
];

/** Wörter und Symbole je Thema, deutsch und englisch. Ein Eintrag darf zu mehreren Themen gehören. */
const THEMA: Partial<Record<FilterId, RegExp>> = {
  menschen: /👨‍👩|👶|💍|💘|💞|💔|❤️|mutter|vater|eltern|geschwister|bruder|schwester|tochter|\bsohn|enkel|hochzeit|heirat|scheidung|geschieden|getrennt|angefreundet|freund|partner|\b(mother|father|mum|mom|dad|parents?|siblings?|brother|sister|daughter|son|grand(child|son|daughter|children)|wedding|married|divorced?|friends?)\b/iu,
  arbeit: /💼|🎓|🎒|🏢|schule|studium|studier|abitur|abschluss|ausbildung|\bnote \d|gehalt|beförder|\bjob|nebenjob|arbeitest|kolleg|chef(in)?\b|\bbüro|entlassen|gekündigt|vorstellungsgespräch|\bfirma|\brente\b|\b(school|college|university|degree|graduat\w*|apprenticeship|salary|promot\w*|jobs?|colleagues?|boss|office|fired|interview|company|retire\w*|work(ing)?)\b/iu,
  geld: /💶|💰|💸|📈|📉|🪙|[€$£¥]|\bkonto|schulden|kredit|aktien|börse|steuer|\bgeerbt|\b(account|debts?|loan|shares|stocks?|tax(es)?|inherit\w*)\b/iu,
  gesundheit: /🤒|🩺|🏥|💊|🤕|🦠|diagnose|krank|gesund|\barzt|ärztin|operation|geheilt|therapie|schlaganfall|verletz|bänderriss|gestorben|\b(diagnos\w*|ill(ness)?|sick|healthy?|doctor|hospital|surgery|healed|therapy|stroke|injur\w*|died)\b/iu,
  hobbys: /hobby|turnier|wettbewerb|pokal|ausstellung|\bgeübt|\bkönnen \d|\b(hobbies|tournament|competition|contest|cup|exhibition|practi[cs]ed|skill \d+)\b/iu,
  recht: /⚖️|🚔|🚓|👮|🔒|anwalt|anwältin|gericht\b|verklag|\bklage|anzeige|polizei|gefängnis|\bhaft|strafe|bewährung|verurteilt|einbruch|\b(lawyer|court|sue[ds]?|lawsuit|police|prison|jail|sentenced?|probation|convicted|burglary)\b/iu,
  erfolge: /🏆|🥇|🏅|^erfolg freigeschaltet|^achievement unlocked/iu,
};

/** Kleinschreibung ohne Akzente. Die Länge bleibt gleich, damit Fundstellen im Original markiert werden können. */
export const einfach = (s: string): string => s.replace(/[^\x20-\x7e]/g, (c) => c.normalize('NFD')[0]).replace(/\p{Lu}/gu, (c) => c.toLowerCase()[0]);

export interface Zeile {
  entry: LogEntry;
  age: number;
  jahr: number;
  symbol: string;
  text: string;
  such: string;
  themen: ReadonlySet<FilterId>;
}

/** Ab so vielen gleichen Einträgen (Zahlen egal) in einem Leben gilt etwas ohne Ereignis als Alltag. */
const ALLTAG = 4;

/** Alle Einträge eines Lebens mit Themen und Suchtext. */
export function logbuch(state: GameState): Zeile[] {
  const { log } = state.character;
  const muster = (e: LogEntry) => e.text.replace(/\d+/g, '#');
  const oft = new Map<string, number>();
  for (const e of log) oft.set(muster(e), (oft.get(muster(e)) ?? 0) + 1);
  const born = jahr(state, 0);
  return log.map((entry) => {
    const [symbol, text] = entryParts(entry);
    const themen = new Set<FilterId>(['alles']);
    if (entry.eventId || oft.get(muster(entry))! < ALLTAG) themen.add('besonderes');
    const voll = `${symbol} ${entry.text}`;
    for (const [id, re] of Object.entries(THEMA)) if (re.test(voll)) themen.add(id as FilterId);
    if (!themen.has('menschen') && ((entry.eventId && catalog.byId.get(entry.eventId)?.subject) || genannt(state, entry.text))) themen.add('menschen');
    return { entry, age: entry.age, jahr: born + entry.age, symbol, text, such: einfach(text), themen };
  });
}

export const suchworte = (suche: string): string[] => einfach(suche).split(/\s+/).filter(Boolean);

/** Jedes Wort muss vorkommen. Eine Zahl trifft auch das Alter und das Kalenderjahr. */
export function finde(zeilen: Zeile[], filter: FilterId, suche: string): Zeile[] {
  const worte = suchworte(suche);
  return zeilen.filter((z) => z.themen.has(filter) && worte.every((w) => z.such.includes(w) || w === String(z.age) || w === String(z.jahr)));
}

/** Zerlegt einen Text in [Stück, getroffen], damit Fundstellen markiert werden können. */
export function markiert(text: string, such: string, worte: string[]): [string, boolean][] {
  const an = new Array<boolean>(text.length).fill(false);
  for (const w of worte) for (let i = such.indexOf(w); i >= 0; i = such.indexOf(w, i + w.length)) an.fill(true, i, i + w.length);
  const out: [string, boolean][] = [];
  for (let i = 0; i < text.length;) {
    let j = i + 1;
    while (j < text.length && an[j] === an[i]) j++;
    out.push([text.slice(i, j), an[i]]);
    i = j;
  }
  return out;
}

export function nachJahren(zeilen: Zeile[]): [number, Zeile[]][] {
  const m = new Map<number, Zeile[]>();
  for (const z of zeilen) {
    const da = m.get(z.age);
    if (da) da.push(z); else m.set(z.age, [z]);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

/** Der gezeigte Lebenslauf als einfacher Text, Einträge immer in voller Länge. */
export function alsText(state: GameState, zeilen: Zeile[], filter: FilterId, suche: string): string {
  const { firstName, lastName, age, alive } = state.character;
  const kopf = [`${firstName} ${lastName}`, alive ? tr`Geboren ${jahr(state, 0)}, heute ${age} Jahre alt` : tr`${jahr(state, 0)} bis ${jahr(state, age)}, ${age} Jahre alt geworden`];
  if (filter !== 'alles') kopf.push(tr`Auswahl: ${FILTER.find((f) => f.id === filter)!.label}`);
  if (suche.trim()) kopf.push(tr`Suche: ${suche.trim()}`);
  const jahre = nachJahren(zeilen).map(([a, list]) => `${tr`Mit ${a}`} (${list[0].jahr})\n${list.map((z) => `- ${z.entry.text}`).join('\n')}`);
  return `${kopf.join('\n')}\n\n${jahre.join('\n\n')}\n\n${APP_NAME}\n`;
}
