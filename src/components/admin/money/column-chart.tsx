"use client";

/**
 * ColumnChart: one series of columns over time, for the revenue screen.
 * Follows the dataviz rules: columns at most 24px wide with a 4px rounded
 * cap and square at the baseline, hairline solid gridlines, compact y
 * ticks, only the newest value labelled, a hover and focus tooltip on
 * every column (its hit area is the whole slot), and no legend because
 * the section title names the one series. The page puts a table of the
 * same values beside it, so the tooltip never gates a number.
 * Colour is the theme's --chart-1 (#2563eb, passes the dataviz validator
 * on white). Dark mode mixes it 12% toward black (#6ea8fe → #5c8dd6), since
 * the dark token is above the validator's lightness band on #191919.
 */

import * as React from "react";

export interface ColumnPoint {
  key: string;
  /** Axis label, e.g. "Mar". */
  label: string;
  value: number;
  /** Tooltip heading, e.g. "March 2026". */
  title: string;
  /** Formatted value, e.g. "R 12 400,00". */
  valueText: string;
  /** Extra tooltip lines. */
  details?: string[];
}

const H = 220;
const PAD = { top: 22, right: 8, bottom: 24, left: 52 };
const MAX_COL = 24;

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** Rand from cents, compact on the axis: R0, R500, R10K, R1.2M. */
export function compactRand(cents: number): string {
  const r = cents / 100;
  if (Math.abs(r) >= 1_000_000) return `R${(r / 1_000_000).toLocaleString("en-ZA", { maximumFractionDigits: 1 })}M`;
  if (Math.abs(r) >= 10_000) return `R${(r / 1_000).toLocaleString("en-ZA", { maximumFractionDigits: 0 })}K`;
  return `R${Math.round(r).toLocaleString("en-ZA").replace(/ /g, " ")}`;
}

/**
 * `unit` sets the axis: rand from cents (the default), or whole counts,
 * whose gridlines stay on whole numbers. A string, not a formatter, so a
 * server page can pass it.
 */
export function ColumnChart({ label, points, unit = "rand" }: { label: string; points: ColumnPoint[]; unit?: "rand" | "count" }) {
  const tick = unit === "count" ? (v: number) => Math.round(v).toLocaleString("en-ZA") : compactRand;
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(640);
  const [hover, setHover] = React.useState<number | null>(null);

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!points.length) return <p className="text-muted-foreground text-sm">Nothing in this range.</p>;

  const top = niceMax(Math.max(...points.map((p) => p.value)));
  const max = unit === "count" ? Math.max(2, Math.ceil(top / 2) * 2) : top;
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / points.length;
  const col = Math.max(2, Math.min(MAX_COL, slot - 2));
  const y = (v: number) => PAD.top + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = (unit === "count" ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((t) => t * max);
  // Thin the x labels so they never collide (about 40px each).
  const every = Math.max(1, Math.ceil(40 / slot));
  const last = points.length - 1;
  const hp = hover === null ? null : points[hover];

  return (
    <div ref={box} className="relative w-full">
      <svg role="img" aria-label={label} width={width} height={H} className="block overflow-visible">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
              {tick(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = PAD.left + i * slot + (slot - col) / 2;
          const top = y(p.value);
          const h = PAD.top + plotH - top;
          const r = Math.min(4, h, col / 2);
          // Rounded cap, square at the baseline.
          const d = h <= 0 ? "" : `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + col - r} Q${x + col},${top} ${x + col},${top + r} V${top + h} Z`;
          return (
            <g key={p.key}>
              {d ? <path d={d} className="fill-[var(--chart-1)] dark:fill-[color-mix(in_oklab,var(--chart-1)_88%,black)]" opacity={hover === null || hover === i ? 1 : 0.55} /> : null}
              {i % every === 0 || i === last ? (
                <text x={PAD.left + i * slot + slot / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                  {p.label}
                </text>
              ) : null}
              {i === last && p.value > 0 ? (
                <text x={x + col / 2} y={top - 6} textAnchor={i === 0 ? "start" : "end"} className="fill-foreground text-[11px] font-medium tabular-nums">
                  {p.valueText}
                </text>
              ) : null}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${p.title}: ${p.valueText}`}
                className="outline-none focus-visible:stroke-ring"
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hp && hover !== null ? (
        <div
          role="status"
          className="bg-popover text-popover-foreground border-border pointer-events-none absolute z-10 rounded-md border px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: Math.min(width - 180, Math.max(0, PAD.left + hover * slot + slot / 2 - 80)),
            top: Math.max(0, y(hp.value) - 64),
          }}
        >
          <p className="text-sm font-semibold tabular-nums">{hp.valueText}</p>
          <p className="text-muted-foreground">{hp.title}</p>
          {hp.details?.map((d) => (
            <p key={d} className="text-muted-foreground tabular-nums">{d}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
