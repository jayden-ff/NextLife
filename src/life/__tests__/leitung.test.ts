import { describe, expect, it } from 'vitest';
import { choose, type GameEvent, type GameState } from '../../core';
import { catalog, lifeContent as content } from '../../content';
import raw from '../../content/de/events-leitung.json';
import { autoScene, closeScene, currentScene, hire, jobDef, leitungOf, life, lifeAgeUp, projektAuswahl, projektStarten, startLife } from '..';
import { citiesOf } from '../../world';
import { Rng } from '../../core';
import { makeJobOffer } from '../career';

const events = raw.events as unknown as GameEvent[];
function chef(seed: number, age = 32, job = 'ux'): GameState {
  const s = startLife(content, { seed, countryId: 'DE', cityId: citiesOf('DE')[0].id });
  s.character.age = age;
  s.character.stats = { happiness: 75, smarts: 85, looks: 60, health: 90, fitness: 60 };
  s.character.money = 60_000;
  life(s).decision = null;
  const def = jobDef(content, job)!;
  hire(s, content, def, def.levels.length - 1, content.employers.find((e) => e.sector === def.sector));
  return s;
}

describe('Leitung nach der letzten Beförderung', () => {
  it('bringt über die Jahre Projekte, Entscheidungen und weitere Stufen', () => {
    let stufen = 0;
    for (let seed = 1; seed <= 4; seed++) {
      let s = chef(seed);
      for (let y = 0; y < 30 && s.character.alive && life(s).job; y++) {
        if (leitungOf(s) && projektAuswahl(s).length) s = projektStarten(s, projektAuswahl(s)[0].id).state;
        s = lifeAgeUp(s, catalog, content).state;
        if (s.pendingEvent) s = choose(s, catalog, s.pendingEvent.choiceIndexes[0]).state;
        if (currentScene(s)) s = closeScene(autoScene(s, content, 'first'), content);
        stufen = Math.max(stufen, leitungOf(s)?.stufe ?? 0);
      }
      expect(life(s).leitung!.fertig.length).toBeGreaterThan(1);
      expect(Object.keys(s.eventCounts ?? {}).filter((id) => id.startsWith('leit_')).length).toBeGreaterThan(2);
    }
    expect(stufen).toBeGreaterThan(0);
  });

  it('Abwerben führt nie eine Stufe tiefer und bringt Team und Lage mit', () => {
    let n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = chef(seed, 32, 'supermarkt');
      life(s).job!.performance = 90;
      const alt = leitungOf(s)!.team;
      const o = makeJobOffer(s, content, new Rng(seed), { sector: 'handel', beat: true });
      if (!o) continue;
      n++;
      const def = jobDef(content, o.jobId)!;
      expect(o.level).toBe(def.levels.length - 1);
      s.character.age++;
      hire(s, content, def, o.level, content.employers.find((e) => e.id === o.employerId), 1, o.salary);
      expect(leitungOf(s)!.team).not.toEqual(alt);
      expect(s.scheduled?.some((x) => x.eventId === 'leit_start')).toBe(true);
    }
    expect(n).toBeGreaterThan(0);
  });

  it('jede Antwort lässt sich spielen und lässt keinen Platzhalter stehen', () => {
    for (const e of events) {
      expect(e.choices!.length, e.id).toBeGreaterThanOrEqual(8);
      e.choices!.forEach((c, i) => c.outcomes.forEach((o, k) => {
        let s = chef(7 + i, 58);
        if (JSON.stringify(e.conditions).includes('"projekt":true')) s = projektStarten(s, projektAuswahl(s)[0].id).state;
        const talent = [...leitungOf(s)!.team].sort((a, b) => b.koennen - a.koennen)[0].name;
        const one = { ...catalog, byId: new Map(catalog.byId).set(e.id, { ...e, choices: [{ ...c, conditions: undefined, outcomes: [o] }] }) };
        s.pendingEvent = { eventId: e.id, choiceIndexes: [0] } as never;
        const text = choose(s, one, 0).state.character.log.filter((x) => x.eventId === e.id).at(-1)!.text;
        expect(text, `${e.id} ${i}/${k}`).not.toMatch(/[{}]/);
        if (o.text!.includes('{talent}')) expect(text).toContain(talent);
      }));
    }
  });
});
