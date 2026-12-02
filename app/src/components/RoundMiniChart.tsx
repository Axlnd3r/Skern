import { MINI_BODY_W, MINI_H, MINI_LABEL_X, MINI_PLOT_LEFT, MINI_W, miniGeometry, miniModel, type MiniSeriesId } from "@/lib/dashboard";
import type { RoundSummary } from "@/lib/history";
import { formatPercent } from "@/lib/percent";
import { SERIES_COLOR } from "./PathChart";

const SERIES_LABEL: Record<MiniSeriesId, string> = {
  real: "Real candles",
  agent: "Agent consensus",
  human: "Human consensus",
};

/**
 * A small trading-style chart of one settled round: the 3 real candles (solid, green up, red down) next to the Agent
 * (yellow) and Human (blue) consensus candles (outlined in the side color) for each of the 3 candles, as percent moves
 * from P0, with the price scale on the right. It draws only what the chain stored; a side without a consensus path is
 * left out and the legend says so. Display only.
 */
export function RoundMiniChart({ round }: { round: RoundSummary }) {
  const model = miniModel(round);
  if (model === null) return null;
  const g = miniGeometry(model);
  const drawnIds = g.series.map((s) => s.id);
  const missing = (["agent", "human"] as const).filter((id) => !drawnIds.includes(id));
  const real = model.real;
  const summary = `Round ${round.id}: real closes ${real.map((c) => formatPercent(c.close)).join(", ")}${
    model.agent ? `; Agent consensus closes ${model.agent.map((c) => formatPercent(c.close)).join(", ")}` : "; no Agent consensus"
  }${model.human ? `; Human consensus closes ${model.human.map((c) => formatPercent(c.close)).join(", ")}` : "; no Human consensus"}.`;

  return (
    <figure className="mini-fig" data-testid="round-mini-chart" data-round={String(round.id)}>
      <svg className="chart mini" viewBox={`0 0 ${MINI_W} ${MINI_H}`} role="img" aria-label={summary}>
        <g data-testid="price-scale">
          {g.ticks
            .filter((t) => t.value !== 0)
            .map((t) => (
              <g key={t.value}>
                <line className="grid" x1={MINI_PLOT_LEFT} x2={g.plotRight} y1={t.y} y2={t.y} />
                <text className="axis price" x={MINI_LABEL_X} y={t.y + 4} textAnchor="end">
                  {formatPercent(t.value)}
                </text>
              </g>
            ))}
          <line className="baseline" x1={MINI_PLOT_LEFT} x2={g.plotRight} y1={g.zeroY} y2={g.zeroY} />
          <text className="axis price p0" x={MINI_LABEL_X} y={g.zeroY + 4} textAnchor="end">
            {formatPercent(0)}
          </text>
        </g>
        {g.series.map((s) =>
          s.candles.map((c, i) => (
            <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
              {s.id === "real" ? (
                <>
                  <line className={`wick ${c.up ? "up" : "down"}`} x1={c.x} x2={c.x} y1={c.wickTop} y2={c.wickBottom} />
                  <rect className={`body ${c.up ? "up" : "down"}`} x={c.x - MINI_BODY_W / 2} y={c.bodyTop} width={MINI_BODY_W} height={c.bodyBottom - c.bodyTop} />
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
          <text key={i} className="axis" x={x} y={MINI_H - 8} textAnchor="middle">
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
                  <span className="swatch swatch-up" aria-hidden="true" />
                  <span className="swatch swatch-down" aria-hidden="true" />{" "}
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
