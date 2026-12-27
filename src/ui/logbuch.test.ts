import { describe, expect, it } from 'vitest';
import { lifeContent } from '../content';
import { jahr, startLife } from '../life';
import { alsText, finde, logbuch, markiert, suchworte } from './logbuch';

const leben = () => {
  const s = startLife(lifeContent, { seed: 5 });
  s.character.log = [
    ...[6, 7, 8, 9].map((age) => ({ age, text: 'Du hast viel gelernt.' })),
    { age: 10, text: '🤒 Diagnose: Grippe.' },
    { age: 22, text: `Zusage! Du arbeitest jetzt bei der Bäckerei Müller (47.751 € im Jahr). ${'Sehr lang. '.repeat(40)}Ende.` },
  ];
  s.character.age = 22;
  return s;
};

describe('Lebenslauf durchsuchen', () => {
  it('findet Wörter ohne Akzente, Alter und Jahr', () => {
    const s = leben();
    const z = logbuch(s);
    expect(finde(z, 'alles', 'MULLER bäck').map((x) => x.age)).toEqual([22]);
    expect(finde(z, 'alles', '10').map((x) => x.age)).toEqual([10]);
    expect(finde(z, 'alles', String(jahr(s, 7))).map((x) => x.age)).toEqual([7]);
    expect(finde(z, 'alles', 'gibtesnicht')).toEqual([]);
  });

  it('filtert nach Thema und blendet Alltag aus', () => {
    const z = logbuch(leben());
    expect(finde(z, 'besonderes', '').map((x) => x.age)).toEqual([10, 22]);
    expect(finde(z, 'gesundheit', '').map((x) => x.age)).toEqual([10]);
    expect(finde(z, 'arbeit', '').map((x) => x.age)).toContain(22);
  });

  it('markiert Fundstellen und gibt Einträge ungekürzt aus', () => {
    const s = leben();
    const z = finde(logbuch(s), 'alles', 'muller');
    const stuecke = markiert(z[0].text, z[0].such, suchworte('muller'));
    expect(stuecke.filter(([, an]) => an).map(([t]) => t)).toEqual(['Müller']);
    expect(stuecke.map(([t]) => t).join('')).toBe(z[0].text);
    const text = alsText(s, z, 'alles', 'muller');
    expect(text).toContain(s.character.log[5].text);
    expect(text).not.toContain('Grippe');
  });
});
