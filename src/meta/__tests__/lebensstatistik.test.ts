import { describe, expect, it } from 'vitest';
import { Rng, type GameState } from '../../core';
import { lifeContent as content } from '../../content';
import { buyProperty, chooseRental, foreclose, goalViews, hire, housing, life, quitSideJob, sellProperty, settleGoals, sideJobOffers, startLife, takeSideJob, toggleGoal } from '../../life';
import { metaContext, metricValue } from '..';

const metric = (s: GameState, id: string) => metricValue(metaContext(s, content), id);

function adult(age = 50): GameState {
  const s = startLife(content, { seed: 21, countryId: 'DE', cityId: 'leipzig' });
  s.character.age = age;
  s.character.money = 2_000_000;
  return s;
}

describe('Lebensstatistik', () => {
  it('zählt jeden Umzug, auch nach Verkauf und Zwangsversteigerung', () => {
    const rented = chooseRental(adult(), 'luxus').state;
    expect(metric(rented, 'moves')).toBe(1);
    const own = buyProperty(rented, content, 'wohnung_klein', { financing: 'bar', moveIn: true }).state;
    expect(metric(own, 'moves')).toBe(2);
    const home = life(own).assets!.homes[0];
    expect(metric(sellProperty(own, home.uid).state, 'moves')).toBe(3);
    foreclose(own, home, new Rng(1));
    expect(metric(own, 'moves')).toBe(3);
    expect(housing(own).homeUid).toBeNull();
  });

  it('das Zuhause-Ziel ist im Jahr des Kaufs erreicht und zählt nur einmal', () => {
    const own = buyProperty(toggleGoal(adult(50), 'haus'), content, 'wohnung_klein', { financing: 'bar', moveIn: true }).state;
    settleGoals(own, content);
    settleGoals(own, content, 51);
    expect(goalViews(own, content).find((g) => g.id === 'haus')?.doneAge).toBe(50);
    expect(life(own).ziele!.done).toHaveLength(1);
  });

  it('zählt Nebenjobs und Jobtitel neben den Berufen', () => {
    let s = adult(17);
    const side = sideJobOffers(s, content).find((o) => o.eligible)!;
    s = takeSideJob(s, content, side.job.id).state;
    s = quitSideJob(s);
    expect(metric(s, 'sideJobs')).toBe(1);
    const job = content.jobs.find((j) => j.id === 'software')!;
    s.character.age = 25;
    hire(s, content, job, 0);
    life(s).job!.steps!.push({ title: 'Chefin', fromAge: 30, salary: 1 });
    expect(metric(s, 'jobs')).toBe(1);
    expect(metric(s, 'jobTitles')).toBe(2);
  });
});
