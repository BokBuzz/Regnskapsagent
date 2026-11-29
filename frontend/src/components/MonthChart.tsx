import { useEffect, useRef, useState } from "react";
import { formatOre, monthLong, monthShort } from "../lib/money";

export interface MonthPoint { month: number; income_ore: number; costs_ore: number; result_ore: number }

/**
 * Resultat per måned som søyler fra nullinjen: overskudd i messing, underskudd i rødt.
 * Én serie, så ingen forklaring trengs. Hover eller tastatur viser tallene.
 */
export function MonthChart({ months, year }: { months: MonthPoint[]; year: number }) {
  const [active, setActive] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 200, padL = 8, padR = 8, padT = 12, padB = 26;
  const slots = 12;
  const max = Math.max(1, ...months.map((m) => Math.abs(m.result_ore)));
  const hasNeg = months.some((m) => m.result_ore < 0);
  const hasPos = months.some((m) => m.result_ore > 0) || !hasNeg;
  const plotH = H - padT - padB;
  const zeroY = padT + (hasNeg && hasPos ? plotH / 2 : hasNeg ? 0 : plotH);
  const scale = (hasNeg && hasPos ? plotH / 2 : plotH) / max;
  const slotW = (W - padL - padR) / slots;
  const barW = Math.max(8, Math.min(36, slotW - 10));
  const r = 4;

  const bar = (m: MonthPoint) => {
    const x = padL + (m.month - 1) * slotW + (slotW - barW) / 2;
    const h = Math.max(m.result_ore === 0 ? 0 : 2, Math.abs(m.result_ore) * scale);
    const up = m.result_ore >= 0;
    const y = up ? zeroY - h : zeroY;
    const rr = Math.min(r, h);
    // Avrundet ende bare ytterst (bort fra nullinjen)
    const d = up
      ? `M${x},${zeroY} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + barW - rr} Q${x + barW},${y} ${x + barW},${y + rr} V${zeroY} Z`
      : `M${x},${zeroY} V${y + h - rr} Q${x},${y + h} ${x + rr},${y + h} H${x + barW - rr} Q${x + barW},${y + h} ${x + barW},${y + h - rr} V${zeroY} Z`;
    return { x, y, h, d, up };
  };

  const act = months.find((m) => m.month === active);
  const ab = act ? bar(act) : null;

  return (
    <div className="chart" ref={box} onMouseLeave={() => setActive(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Resultat per måned ${year}`}>
        <line className="zero" x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} />
        {months.map((m) => {
          const b = bar(m);
          return (
            <g key={m.month}>
              <rect x={padL + (m.month - 1) * slotW} y={padT} width={slotW} height={plotH} fill="transparent"
                onMouseEnter={() => setActive(m.month)} />
              {m.result_ore !== 0 && (
                <path className="bar" d={b.d} fill={b.up ? "var(--chart-pos)" : "var(--chart-neg)"} tabIndex={0}
                  aria-label={`${monthLong(m.month)}: resultat ${formatOre(m.result_ore)} kr`}
                  onMouseEnter={() => setActive(m.month)} onFocus={() => setActive(m.month)} onBlur={() => setActive(null)} />
              )}
            </g>
          );
        })}
        {Array.from({ length: slots }, (_, i) => (
          <text key={i} className="axis" x={padL + i * slotW + slotW / 2} y={H - 8} textAnchor="middle"
            style={{ fontWeight: active === i + 1 ? 700 : 400 }}>{monthShort(i + 1)}</text>
        ))}
      </svg>
      {act && ab && (
        <div className="chart-tip" style={{ left: `${((ab.x + barW / 2) / W) * 100}%`, top: `${((ab.up ? ab.y : zeroY) / H) * 100}%` }}>
          <div style={{ fontWeight: 650, marginBottom: 2 }}>{monthLong(act.month)}</div>
          <div>Inntekter <span className="amt">{formatOre(act.income_ore)}</span></div>
          <div>Kostnader <span className="amt">{formatOre(act.costs_ore)}</span></div>
          <div>Resultat <span className={`amt ${act.result_ore < 0 ? "neg" : ""}`}>{formatOre(act.result_ore)}</span></div>
        </div>
      )}
    </div>
  );
}
