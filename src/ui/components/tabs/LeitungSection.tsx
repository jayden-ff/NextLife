import type { Game } from '../../../app/useGame';
import {
  absichern, foerdern, formatMoney, jahre, leitungOf, life, naechsteStufe, projektAuswahl, projektBonus, projektChance,
  projektDef, projektStarten, teamabend, teamabendKosten, trennen, vollgas } from '../../../life';
import { lageOf } from '../../../life/leitung-titel';
import { tr } from '../../../i18n';
import { ChanceBar } from '../charts/LineChart';
import { NameFace } from '../PersonFace';

/** Leitung: laufendes Projekt, Team und der Weg zur nächsten Stufe. Erscheint erst ganz oben auf der Karriereleiter. */
export function LeitungSection({ game }: { game: Game }) {
  const { state, content } = game;
  const d = leitungOf(state);
  if (!d) return null;
  const age = state.character.age;
  const done = (id: string) => life(state).actionsThisYear.includes(`leitung:${id}`);
  const lage = lageOf(d.lage);
  const def = d.projekt && projektDef(d.projekt.id);
  const next = naechsteStufe(state, content);
  const chance = (id: string, stand = 0) => Math.round(projektChance(state, id, stand) * 100);
  const gelungen = d.fertig.filter((f) => f.note === 'gut').length;
  return (
    <section className="activity-section">
      <h3 className="section-title">{tr`🧭 Deine Leitung`}</h3>
      <p className="muted small">{lage.emoji} <strong>{lage.name}.</strong> {lage.text}</p>
      <p className="muted small">
        {tr`Ansehen in der Branche: ${Math.round(d.ruf)} von 100.`}{' '}
        {gelungen > 0 && tr`Gelungene Projekte: ${gelungen}.`}{' '}
        {next.titel && (next.ok
          ? tr`Bereit für: ${next.titel}. Das Angebot kommt in den nächsten Jahren.`
          : tr`Nächste Stufe: ${next.titel} (${next.grund ?? ''}).`)}
      </p>

      {def && d.projekt ? (
        <div className="person">
          <div className="person-head">
            <span className="job-emoji" aria-hidden="true">{def.emoji}</span>
            <span className="job-info">
              <span className="job-title">{def.name}</span>
              <span className="muted small">{tr`Noch ${jahre(Math.max(1, d.projekt.bis - age))}`}{d.projekt.sicher ? tr` · abgesichert` : ''}</span>
              <ChanceBar percent={chance(def.id, d.projekt.stand)} label={tr`Erfolg`} />
            </span>
          </div>
          <div className="chip-row">
            <button type="button" className="btn btn-secondary btn-small" disabled={done('projekt')} onClick={() => game.run(vollgas)}>{tr`🔥 Vollgas`}</button>
            <button type="button" className="btn btn-secondary btn-small" disabled={done('projekt') || d.projekt.sicher} onClick={() => game.run(absichern)}>{tr`🛟 Absichern, halbe Prämie`}</button>
          </div>
        </div>
      ) : (
        <>
          <h4 className="section-title small">{tr`Was packst du an?`}</h4>
          <ul className="job-list">
            {projektAuswahl(state).map((p) => (
              <li key={p.id} className="job">
                <span className="job-emoji" aria-hidden="true">{p.emoji}</span>
                <div className="job-info">
                  <span className="job-title">{p.name}</span>
                  <span className="muted small">{jahre(p.jahre)} · {tr`Prämie ${projektBonus(p)} % vom Jahresgehalt`}</span>
                  <ChanceBar percent={chance(p.id)} label={tr`Erfolg`} />
                </div>
                <button type="button" className="btn btn-primary btn-small" disabled={done('start')} onClick={() => game.run((s) => projektStarten(s, p.id))}>{tr`Starten`}</button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4 className="section-title small">{tr`Dein Team`}</h4>
      <ul className="job-list">
        {d.team.map((m) => (
          <li key={m.id} className="person">
            <div className="person-head">
              <NameFace name={m.name} mood={m.laune} />
              <span className="job-info">
                <span className="job-title">{m.name}</span>
                <span className="muted small">{m.macke}</span>
                <span className="muted small">{tr`Können ${Math.round(m.koennen)} · Laune ${Math.round(m.laune)}`}</span>
              </span>
            </div>
            <div className="chip-row">
              <button type="button" className="btn btn-secondary btn-small" disabled={done('person')} onClick={() => game.run((s) => foerdern(s, m.id))}>{tr`🌱 Fördern`}</button>
              <button type="button" className="btn btn-ghost btn-danger btn-small" disabled={done('person')} onClick={() => game.run((s) => trennen(s, content, m.id))}>{tr`Trennen`}</button>
            </div>
          </li>
        ))}
      </ul>
      <div className="chip-row">
        <button type="button" className="btn btn-secondary btn-small" disabled={done('abend')} onClick={() => game.run(teamabend)}>{tr`🍕 Teamabend · ${formatMoney(teamabendKosten(state), state)}`}</button>
      </div>
    </section>
  );
}
