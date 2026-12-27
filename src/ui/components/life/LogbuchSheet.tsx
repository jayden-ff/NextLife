/* Ganzer Lebenslauf zum Suchen, Filtern und Sichern. */
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import type { GameState } from '../../../core';
import { APP_SLUG } from '../../../app/brand';
import { shareFile } from '../../../app/native';
import { tr } from '../../../i18n';
import { useT } from '../../../i18n/useT';
import { alsText, FILTER, finde, logbuch, markiert, nachJahren, suchworte, type FilterId } from '../../logbuch';
import { Sheet } from '../Sheet';

export function LogbuchSheet({ state, onClose }: { state: GameState; onClose: () => void }) {
  const t = useT();
  const [suche, setSuche] = useState('');
  const [filter, setFilter] = useState<FilterId>('alles');
  const [info, setInfo] = useState<string | null>(null);
  const liste = useRef<HTMLDivElement>(null);
  const zeilen = useMemo(() => logbuch(state), [state]);
  const filters = useMemo(() => FILTER.filter((f) => zeilen.some((z) => z.themen.has(f.id))), [zeilen]);
  // Tippen bleibt flüssig, die lange Liste zieht nach.
  const spaeter = useDeferredValue(suche);
  const treffer = useMemo(() => finde(zeilen, filter, spaeter), [zeilen, filter, spaeter]);
  const zeigen = useMemo(() => {
    const worte = suchworte(spaeter);
    return nachJahren(treffer).map(([a, list]) => (
      <section key={a} className="logbuch-jahr">
        <h3>{a}<small>{list[0].jahr}</small></h3>
        <ul>
          {list.map((z, i) => (
            <li key={i}>
              <span className="entry-sym" aria-hidden="true">{z.symbol || <i className="entry-dot" />}</span>
              <span>{worte.length ? markiert(z.text, z.such, worte).map(([s, an], j) => (an ? <mark key={j}>{s}</mark> : s)) : z.text}</span>
            </li>
          ))}
        </ul>
      </section>
    ));
  }, [treffer, spaeter]);

  const nachOben = () => { setInfo(null); liste.current?.scrollTo({ top: 0 }); };
  const sichern = async () => {
    const jetzt = finde(zeilen, filter, suche);
    const { firstName, lastName } = state.character;
    const name = `${firstName}-${lastName}`.toLowerCase().replace(/[^\p{L}\d]+/gu, '-');
    const file = new File([alsText(state, jetzt, filter, suche)], `${APP_SLUG}-${name}.txt`, { type: 'text/plain' });
    if (await shareFile(file)) setInfo(tr`Lebenslauf gesichert.`);
  };

  return (
    <Sheet title={t('label.lifeLog')} onClose={onClose} className="logbuch">
      <div className="logbuch-kopf">
        <input
          type="search"
          className="input"
          value={suche}
          onChange={(e) => { setSuche(e.target.value); nachOben(); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          placeholder={tr`Wort, Alter oder Jahr`}
          aria-label={tr`Lebenslauf durchsuchen`}
          autoComplete="off"
          enterKeyHint="search"
        />
        <div className="logbuch-filter" role="radiogroup" aria-label={tr`Einträge filtern`}>
          {filters.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} className="chip" onClick={() => { setFilter(f.id); nachOben(); }}>{f.label}</button>
          ))}
        </div>
        <div className="logbuch-stand">
          <span role="status">{info ?? (treffer.length === 1 ? tr`1 Eintrag` : tr`${treffer.length} Einträge`)}</span>
          <button type="button" onClick={sichern} disabled={treffer.length === 0}>{tr`Als Text sichern`}</button>
        </div>
      </div>
      <div className="logbuch-liste" ref={liste}>
        {treffer.length ? zeigen : <p className="muted">{tr`Dazu steht nichts in deinem Lebenslauf.`}</p>}
      </div>
    </Sheet>
  );
}
