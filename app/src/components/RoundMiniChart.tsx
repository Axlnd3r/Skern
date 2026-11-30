import { MINI_BODY_W, MINI_H, MINI_W, miniGeometry, miniModel, type MiniSeriesId } from "@/lib/dashboard";
import type { RoundSummary } from "@/lib/history";
import { formatPercent } from "@/lib/percent";
import { bodyFill, HatchDefs, hatchIds } from "./ChartHatch";
import { SERIES_COLOR } from "./PathChart";

const SERIES_LABEL: Record<MiniSeriesId, string> = {
  real: "Real candles",
  agent: "Agent consensus",
  human: "Human consensus",
};

/**
 * A small chart of one settled round: the 3 real candles (hatched, green slash up, red backslash down) next to the Agent
 * and Human consensus candles (outlined in the side color) for each of the 3 candles, as percent moves from P0. It draws
 * only what the chain stored; a side without a consensus path is left out and the legend says so. Display only.
 */
export function RoundMiniChart({ round }: { round: RoundSummary }) {
  const model = miniModel(round);
  if (model === null) return null;
  const g = miniGeometry(model);
  const hatch = hatchIds(`mini-${round.simulated ? "sim" : "chain"}-${round.id}`);
  const drawnIds = g.series.map((s) => s.id);
  const missing = (["agent", "human"] as const).filter((id) => !drawnIds.includes(id));
  const real = model.real;
  const summary = `Round ${round.id}: real closes ${real.map((c) => formatPercent(c.close)).join(", ")}${
    model.agent ? `; Agent consensus closes ${model.agent.map((c) => formatPercent(c.close)).join(", ")}` : "; no Agent consensus"
  }${model.human ? `; Human consensus closes ${model.human.map((c) => formatPercent(c.close)).join(", ")}` : "; no Human consensus"}.`;

  return (
    <figure className="mini-fig" data-testid="round-mini-chart" data-round={String(round.id)}>
      <svg className="chart mini" viewBox={`0 0 ${MINI_W} ${MINI_H}`} role="img" aria-label={summary}>
        <HatchDefs ids={hatch} />
        <line className="baseline" x1={6} x2={MINI_W - 6} y1={g.zeroY} y2={g.zeroY} />
        <text className="axis" x={8} y={g.zeroY - 5}>
          P0
        </text>
        <text className="axis" x={MINI_W - 8} y={g.top - 2} textAnchor="end">
          {formatPercent(g.range)}
        </text>
        <text className="axis" x={MINI_W - 8} y={g.bottom - 4} textAnchor="end">
          {formatPercent(-g.range)}
        </text>
        {g.series.map((s) =>
          s.candles.map((c, i) => (
            <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
              {s.id === "real" ? (
                <>
                  <line className="wick" x1={c.x} x2={c.x} y1={c.wickTop} y2={c.wickBottom} />
                  <rect className="body" fill={bodyFill(hatch, c.up)} x={c.x - MINI_BODY_W / 2} y={c.bodyTop} width={MINI_BODY_W} height={c.bodyBottom - c.bodyTop} />
                </>
              ) : (
                <>
                  <line className="series-wick" x1={c.x} x2={c.x} y1={c.wickTop} y2={c.wickBottom} style={{ stroke: SERIES_COLOR[s.id] }} />
                  <rect
                    className="series-body"
                    x={c.x - MINI_BODY_W / 2}
                    y={c.bodyTop}
                    width={MINI_BODY_W}
                    height={c.bodyBottom - c.bodyTop}
                    style={{ stroke: SERIES_COLOR[s.id] }}
                  />
                </>
              )}
            </g>
          )),
        )}
        {g.slots.map((x, i) => (
          <text key={i} className="axis" x={x} y={MINI_H - 6} textAnchor="middle">
            Candle {i + 1}
          </text>
        ))}
      </svg>
      <figcaption>
        <ul className="legend mini-legend" aria-label={`Legend for round ${round.id}`}>
          {g.series.map((s) => (
            <li key={s.id} data-legend={s.id}>
              {s.id === "real" ? (
                <>
                  <svg className="swatch-hatch" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                    <rect x="1" y="1" width="12" height="12" fill={bodyFill(hatch, true)} />
                  </svg>
                  <svg className="swatch-hatch" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                    <rect x="1" y="1" width="12" height="12" fill={bodyFill(hatch, false)} />
                  </svg>{" "}
                </>
              ) : (
                <span className="swatch" style={{ background: "var(--card)", borderColor: SERIES_COLOR[s.id] }} />
              )}
              {SERIES_LABEL[s.id]}
            </li>
          ))}
          {missing.map((id) => (
            <li key={id} data-legend-missing={id} className="legend-missing">
              {SERIES_LABEL[id]}: none
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
