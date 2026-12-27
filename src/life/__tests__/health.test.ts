import { describe, expect, it } from 'vitest';
import { Rng, type GameState } from '../../core';
import { lifeContent } from '../../content';
import { activeIllnesses, deathCause, illnessStatus, krankenbilanz, life, startLife, yearHealth } from '..';

function adult(age: number): GameState {
  const s = startLife(lifeContent, { seed: 7, countryId: 'DE', cityId: 'hannover', firstName: 'Greta' });
  s.character.age = age;
  return s;
}

/** Spielt Jahre mit einer Krankheit und hält Figur und Werte am Leben. */
function sick(id: string, treated: boolean, years: number, seed: number): GameState {
  const s = adult(40);
  life(s).illnesses = [{ id, sinceAge: 40, treated }];
  const rng = new Rng(seed);
  for (let i = 1; i <= years; i++) {
    s.character.age = 40 + i;
    s.character.stats.health = 90;
    yearHealth(s, lifeContent, rng, 40 + i);
  }
  return s;
}

describe('Krankheiten mit Verlauf', () => {
  it('Behandeltes heilt oder wird chronisch, bleibt aber nie ewig in Behandlung', () => {
    let healed = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = sick('arthrose', true, 5, seed);
      const ill = activeIllnesses(s, lifeContent).find((i) => i.id === 'arthrose' && i.sinceAge === 40);
      if (ill) expect(illnessStatus(s, ill)).toBe('Chronisch, gut eingestellt');
      else {
        healed++;
        expect(krankenbilanz(s, lifeContent).ueberstanden.map((x) => x.def.id)).toContain('arthrose');
      }
    }
    expect(healed).toBeGreaterThan(5);
  });

  it('Ein Schlaganfall hinterlässt oft Folgen, sonst gilt er als überstanden', () => {
    const left = Array.from({ length: 30 }, (_, seed) => sick('schlaganfall', false, 1, seed + 1))
      .filter((s) => life(s).illnesses!.some((i) => i.id === 'schlaganfall_folgen'));
    expect(left.length).toBeGreaterThan(10);
    expect(left.length).toBeLessThan(28);
    // Die Folge zählt nicht als eigene überstandene Krankheit.
    expect(krankenbilanz(left[0], lifeContent).ueberstanden.map((x) => x.def.id)).toContain('schlaganfall');
  });

  it('Die Todesursache kennt die Vorgeschichte', () => {
    const s = adult(75);
    expect(deathCause(s, lifeContent)).toBeUndefined();
    life(s).illnesses = [{ id: 'migraene', sinceAge: 40, treated: true }];
    expect(deathCause(s, lifeContent)).toBeUndefined();
    life(s).illnesses!.push({ id: 'bluthochdruck', sinceAge: 60, treated: true }, { id: 'schlaganfall', sinceAge: 74, treated: false });
    expect(deathCause(s, lifeContent)).toBe('Folgen des Schlaganfalls');
    life(s).illnesses = [];
    life(s).krankenakte = [{ id: 'schlaganfall', von: 60, bis: 61 }];
    expect(deathCause(s, lifeContent)).toBeUndefined();
  });
});
