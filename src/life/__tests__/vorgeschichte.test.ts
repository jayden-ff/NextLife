import { describe, expect, it } from 'vitest';
import { conditionContext, isEligible, type GameEvent, type GameState } from '../../core';
import { allEvents, catalog, lifeContent } from '../../content';
import { assets, ausgezogen, forcePrompt, handwerkerDa, housing, klagePasst, life, lifeAgeUp, market, startLife, wohnart } from '..';

/* Vorgeschichte (vorgeschichte.ts): Ereignisse setzen nur voraus, was es im Leben wirklich gab. */

function adult(age = 40): GameState {
  const s = startLife(lifeContent, { seed: 5, countryId: 'DE' });
  s.character.age = age;
  s.character.money = 50_000;
  s.character.flags.push('fuehrerschein');
  return s;
}
const kommt = (s: GameState, id: string) => isEligible((allEvents as GameEvent[]).find((e) => e.id === id)!, s.character, [], conditionContext(catalog, s));

describe('Vorgeschichte', () => {
  it('Panne, Blitzer und Schlagloch nur mit eigenem Auto', () => {
    const s = adult();
    for (const id of ['auto_panne', 'blitzer', 'recht_schlagloch']) expect(kommt(s, id), id).toBe(false);
    assets(s).cars.push({ uid: 'c1', id: 'klein', name: 'Test', value: 5000, upkeep: 1000, loan: 0, boughtAge: 39 } as never);
    for (const id of ['auto_panne', 'blitzer', 'recht_schlagloch']) expect(kommt(s, id), id).toBe(true);
  });

  it('Handwerker und Pfusch nur nach einem Auftrag', () => {
    const s = adult();
    expect(klagePasst(s, 'handwerker')).toBe(false);
    expect(kommt(s, 'recht_pfusch')).toBe(false);
    housing(s).handwerker = { was: 'bad', age: 39 };
    expect(klagePasst(s, 'handwerker')).toBe(true);
    expect(kommt(s, 'recht_pfusch')).toBe(true);
    housing(s).handwerker = { was: 'maler', age: 39 };
    expect(kommt(s, 'recht_pfusch')).toBe(false);
    s.character.age = 50;
    expect(handwerkerDa(s, 4)).toBe(false);
  });

  it('ohne Vorgeschichte bleiben nur allgemeine Klagen, und keine kommt doppelt', () => {
    let s = adult();
    life(s).career = [];
    const texts = [1, 2, 3].map(() => {
      s = forcePrompt(s, lifeContent, 'klage');
      return market(s).prompt!.text.split(' Gefordert')[0];
    });
    expect(new Set(texts).size).toBe(3);
    expect(texts.join()).not.toMatch(/Handwerker|Vermieter|Autotür|Baum|Arbeitgeber/);
  });

  it('merkt sich den Auszug aus einer Mietwohnung', () => {
    const quiet = { ...catalog, list: [] };
    const year = (x: GameState) => lifeAgeUp({ ...x, pendingEvent: null, scheduled: [] }, quiet, lifeContent).state;
    let s = adult(30);
    Object.assign(housing(s), { rental: 'klein', auto: false, homeUid: null });
    s = year(s);
    expect(wohnart(s)).toBe('miete');
    expect(ausgezogen(s, 1)).toBe(false);
    housing(s).rental = 'mittel';
    s = year(s);
    expect(ausgezogen(s, 1)).toBe(true);
    expect(kommt(s, 'recht_kaution')).toBe(true);
  });
});
