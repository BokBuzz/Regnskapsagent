import { useState } from "react";
import { ChartColumn, Table2 } from "lucide-react";
import { formatOre, monthLong, monthShort } from "../lib/money";

export interface MonthPoint { month: number; income_ore: number; costs_ore: number; result_ore: number }

// Samme skala på begge sider av null, med lesbare trinn også for svært små tall.
function resultAxis(months: MonthPoint[]) {
  const values = months.map(m => m.result_ore);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const unit = Math.max(1, (hi - lo) / 4);
  const power = 10 ** Math.floor(Math.log10(unit));
  const step = Math.ceil(([1, 2, 2.5, 5, 10].find(k => k * power >= unit) ?? 10) * power);
  const bottom = Math.floor(lo / step) * step;
  const top = Math.ceil(hi / step) * step || (lo ? 0 : step);
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);
  return { ticks, position: (value: number) => ((value - bottom) / (top - bottom)) * 100 };
}

const shortNumber = new Intl.NumberFormat("nb-NO", { notation: "compact", maximumFractionDigits: 2 });

function ResultTable({ months, year }: { months: MonthPoint[]; year: number }) {
  return (
    <div className="month-table" tabIndex={0} role="region" aria-label={`Resultat per måned ${year}, i kroner`}>
      <table>
        <thead>
          <tr><th scope="col">Måned</th><th scope="col">Inntekter</th><th scope="col">Kostnader</th><th scope="col">Resultat</th></tr>
        </thead>
        <tbody>
          {months.map(m => (
            <tr key={m.month}>
              <th scope="row">{monthLong(m.month)}</th>
              <td>{formatOre(m.income_ore)}</td>
              <td>{formatOre(m.costs_ore)}</td>
              <td className={m.result_ore < 0 ? "neg" : ""}>{formatOre(m.result_ore)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MonthChart({ months, year }: { months: MonthPoint[]; year: number }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { ticks, position } = resultAxis(months);
  const zero = position(0);
  const act = months.find(m => m.month === active);
  const title = `Resultat per måned ${year}`;

  return (
    <div className="monthly">
      <div className="monthly-switch">
        <h3>Resultat per måned <span>· {year}</span></h3>
        <div role="group" aria-label="Visning">
          <button type="button" aria-label="Vis diagram" title="Vis diagram" aria-pressed={!table}
            onClick={() => setTable(false)}><ChartColumn size={17} aria-hidden /></button>
          <button type="button" aria-label="Vis tabell" title="Vis tabell" aria-pressed={table}
            onClick={() => { setActive(null); setTable(true); }}><Table2 size={16} aria-hidden /></button>
        </div>
      </div>
      {table ? <ResultTable months={months} year={year} /> : (
        <div className="month-figure" onMouseLeave={() => setActive(null)}
          onKeyDown={e => { if (e.key === "Escape") setActive(null); }}>
          <div className="month-scale" role="img" aria-label={title}>
            {ticks.map(t => (
              <div key={t} className={t === 0 ? "axis-zero" : ""} style={{ bottom: `${position(t)}%` }}>
                <span>{shortNumber.format(t / 100)}</span>
              </div>
            ))}
          </div>
          <div className="month-bars">
            {Array.from({ length: 12 }, (_, i) => {
              const m = months.find(o => o.month === i + 1);
              const x = m ? position(m.result_ore) : zero;
              const selected = m && m.month === active;
              return (
                <div key={i} className={selected ? "current" : ""}>
                  {m && m.result_ore !== 0 && (
                    <button type="button" aria-label={`${monthLong(m.month)}: resultat ${formatOre(m.result_ore)} kr`}
                      onMouseEnter={() => setActive(m.month)} onFocus={() => setActive(m.month)}
                      onBlur={() => setActive(null)} onClick={() => setActive(m.month)}>
                      <span className={x > zero ? "positive" : "negative"} style={{
                        height: `${Math.abs(x - zero)}%`, bottom: `${Math.min(zero, x)}%`,
                      }} />
                    </button>
                  )}
                  <span className="month-name" aria-hidden>
                    <span>{monthShort(i + 1)}</span><span>{monthShort(i + 1)[0]}</span>
                  </span>
                </div>
              );
            })}
          </div>
          {act && (
            <div className="month-tooltip" aria-hidden
              style={{ left: `clamp(min(50%, 107px), ${((act.month - .5) / 12) * 100}%, max(50%, 100% - 107px))` }}>
              <strong>{monthLong(act.month)} {year}</strong>
              <div>Inntekter <span>{formatOre(act.income_ore)}</span></div>
              <div>Kostnader <span>{formatOre(act.costs_ore)}</span></div>
              <div>Resultat <span>{formatOre(act.result_ore)}</span></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
