import type { GameState } from '../core';
import { tr } from '../i18n';
import { registerYearHook } from './hooks';
import { breakUp, partnerOf, registerInteractions, type Person } from './people';
import { addStat, clamp, hasFlag, log } from './util';
import * as world from '../world';

/*
 * Ehekrise: Keine Ehe endet mehr ohne Vorwarnung. Unter Bindung 35 beginnt eine Krise mit drei Stufen (Warnung, Krise,
 * Ultimatum), je Jahr eine Frage aus events-ehe. Erst ein Jahr nach dem Ultimatum kann der andere die Scheidung einreichen.
 * Gegensteuern: Antworten, Paartherapie und Aussprache. Ab Bindung 45 ist die Krise vorbei, nach dem Ultimatum schon ab 30.
 */

export interface EheKrise {
  /** Alter beim Beginn. */
  seit: number;
  /** 1 Warnung, 2 Krise, 3 Ultimatum. */
  stufe: 1 | 2 | 3;
  /** Geplantes Ereignis dieser Stufe und seit wann. Ohne gestellte Frage geht es nicht weiter. */
  frage?: { id: string; am: number };
}

const START = 35;
const GUT = 45;
/** Nach dem Ultimatum reicht weniger zum Bleiben. */
const BLEIBT = 30;
const PAUSE = 3;
/** Je Stufe die möglichen Ereignisse, abwechselnd. */
const FRAGEN: Record<EheKrise['stufe'], string[]> = {
  1: ['ehe_stille', 'ehe_kalender'],
  2: ['ehe_sofa', 'ehe_streit'],
  3: ['ehe_ultimatum'],
};

/** Die laufende Krise der eigenen Ehe. */
export function eheKrise(state: GameState): { p: Person; krise: EheKrise } | undefined {
  const p = partnerOf(state);
  return p?.role === 'ehepartner' && !p.spieler && p.krise ? { p, krise: p.krise } : undefined;
}

/** Kurzer Stand für die Ansicht. */
export function krisenText(p: Person): string {
  const k = p.krise;
  if (!k || p.role !== 'ehepartner') return '';
  if (k.stufe === 3) return p.bond >= BLEIBT ? tr`⚠️ Letzte Chance. Bleibt es so nah wie jetzt, hält eure Ehe.` : tr`⚠️ Letzte Chance. Ohne mehr Nähe kommt nächstes Jahr die Scheidung.`;
  return k.stufe === 2 ? tr`⚠️ Ehekrise. Mehr Nähe hilft, sonst folgt ein Ultimatum.` : tr`⚠️ Es kriselt. Noch ist viel Zeit, etwas zu tun.`;
}

function frage(state: GameState, p: Person, k: EheKrise, age: number) {
  const ids = FRAGEN[k.stufe];
  const seen = (id: string) => state.eventCounts?.[id] ?? 0;
  const id = ids.reduce((a, b) => (seen(b) < seen(a) ? b : a));
  k.frage = { id, am: age };
  // Vorne einreihen: Die Vorwarnung darf nicht hinter anderen Folgen warten.
  (state.scheduled ??= []).unshift({ eventId: id, atAge: age, subjectId: p.id });
}

registerYearHook((state, _content, _rng, age) => {
  const p = partnerOf(state);
  if (!p || p.role !== 'ehepartner' || p.spieler || hasFlag(state, 'inHaft')) return;
  const n = p.firstName;
  const k = p.krise;
  if (!k) {
    if (p.bond >= START || (p.bond >= 15 && age - (p.krisenEnde ?? -99) < PAUSE)) return;
    p.krise = { seit: age, stufe: 1 };
    log(state, tr`⚠️ Zwischen dir und ${n} ist es still geworden. Eure Ehe braucht Zeit.`, age);
    frage(state, p, p.krise, age);
    return;
  }
  const gestellt = !k.frage || (state.eventAges?.[k.frage.id] ?? -1) >= k.frage.am;
  if (p.bond >= GUT || (k.stufe === 3 && gestellt && p.bond >= BLEIBT)) {
    delete p.krise;
    p.krisenEnde = age;
    state.scheduled = state.scheduled?.filter((x) => x.eventId !== k.frage?.id);
    addStat(state, 'happiness', 5);
    log(state, tr`💞 ${n} und du, ihr habt die Krise überstanden.`, age);
    return;
  }
  if (!gestellt) {
    if (!state.scheduled?.some((x) => x.eventId === k.frage!.id)) frage(state, p, k, age);
    return;
  }
  if (k.stufe === 3) {
    const jahre = age - k.seit;
    breakUp(state, p, tr`💔 Nach ${jahre} Jahren Krise reicht ${n} die Scheidung ein.`);
    return;
  }
  k.stufe = k.stufe === 1 ? 2 : 3;
  frage(state, p, k, age);
});

registerInteractions({
  options: (state, p) => p.role === 'ehepartner' && p.krise && !p.spieler && !hasFlag(state, 'inHaft')
    ? [
        { id: 'paartherapie', label: tr`Paartherapie`, emoji: '🛋️', cost: world.localPrice(state, 900), chance: 0.85, first: true },
        { id: 'aussprache', label: tr`Aussprache`, emoji: '🫖', chance: 0.65, first: true },
      ]
    : [],
  run: (_state, _content, p, action, rng) => {
    const n = p.firstName;
    const ok = rng.chance(action.chance ?? 0.5);
    const delta = action.id === 'paartherapie' ? (ok ? rng.int(12, 18) : 2) : ok ? rng.int(9, 14) : -4;
    p.bond = clamp(p.bond + delta, 0, 100);
    if (action.id === 'paartherapie') {
      return { success: ok, text: ok
        ? tr`Zehn Sitzungen, zwei Packungen Taschentücher. ${n} lacht wieder über deine Witze, meistens.`
        : tr`Der Therapeut schaut öfter auf die Uhr als ${n}. Immerhin wart ihr zusammen dort.` };
    }
    return { success: ok, text: ok
      ? tr`Drei Kannen Tee, kein Handy. ${n} sagt Dinge, die längst hätten gesagt werden müssen. Du auch.`
      : tr`Nach zehn Minuten geht es wieder um die Spülmaschine. ${n} geht früh schlafen.` };
  },
});
