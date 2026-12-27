import { describe, expect, it } from 'vitest';
import { applyEffects, Rng, type GameState } from '../../core';
import { catalog, lifeContent } from '../../content';
import { addPerson, eheKrise, interact, interactionsFor, lifeAgeUp, lifeChoose, personById, startLife } from '..';

function ehe(bond: number) {
  const s = startLife(lifeContent, { seed: 21, countryId: 'DE' });
  s.character.age = 40;
  s.character.money = 90_000;
  s.character.stats.health = 100;
  const p = addPerson(s, lifeContent, new Rng(4), { role: 'ehepartner', ageRange: [39, 41], origin: 'dating', bond });
  s.character.flags.push('verheiratet', 'inBeziehung');
  return { s, id: p.id };
}
/** Ein Jahr weiter, offene Frage mit der ersten Antwort lösen, dann die Bindung festhalten. */
function jahr(s: GameState, id: string, bond: number) {
  let n = lifeAgeUp({ ...s, pendingEvent: null }, catalog, lifeContent).state;
  const frage = n.pendingEvent?.eventId;
  if (frage) n = lifeChoose(n, catalog, n.pendingEvent!.choiceIndexes[0]).state;
  personById(n, id)!.bond = bond;
  return { n, frage };
}

describe('Ehekrise', () => {
  it('kündigt die Scheidung mit drei Fragen in drei Jahren an', () => {
    let { s, id } = ehe(5);
    const fragen: (string | undefined)[] = [];
    for (let i = 0; i < 3; i++) {
      const r = jahr(s, id, 5);
      s = r.n;
      fragen.push(r.frage);
      if (personById(s, id)!.role === 'ex') return expect(r.frage).toBe('ehe_ultimatum');
    }
    expect(fragen[0]).toMatch(/ehe_(stille|kalender)/);
    expect(fragen[1]).toMatch(/ehe_(sofa|streit)/);
    expect(fragen[2]).toBe('ehe_ultimatum');
    s = jahr(s, id, 5).n;
    expect(personById(s, id)!.role).toBe('ex');
  });

  it('endet, sobald man sich wieder nah ist', () => {
    const { s, id } = ehe(20);
    let n = jahr(s, id, 20).n;
    expect(eheKrise(n)?.krise.stufe).toBe(1);
    expect(interactionsFor(n, personById(n, id)!).map((a) => a.id)).toContain('paartherapie');
    n = interact(n, lifeContent, id, 'paartherapie').state;
    expect(personById(n, id)!.bond).toBeGreaterThan(20);
    n = jahr(n, id, 60).n;
    n = jahr(n, id, 60).n;
    expect(eheKrise(n)).toBeUndefined();
    expect(personById(n, id)!.role).toBe('ehepartner');
  });

  it('macht aus überraschenden Trennungen eine Krise und aus fairen eine günstigere Scheidung', () => {
    const { s, id } = ehe(90);
    applyEffects(s, { breakUp: 'krise' } as never, new Rng(1), catalog.effectHandlers);
    expect(personById(s, id)!.role).toBe('ehepartner');
    expect(eheKrise(s)?.krise.stufe).toBe(1);
    const hart = structuredClone(s);
    applyEffects(s, { breakUp: 'fair' } as never, new Rng(1), catalog.effectHandlers);
    applyEffects(hart, { breakUp: true } as never, new Rng(1), catalog.effectHandlers);
    expect(s.character.money).toBeGreaterThan(hart.character.money);
  });
});
