"use client";

import { memo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type ChartType = "bar" | "line" | "area" | "pie" | "donut" | "scatter" | "radar";

interface ChartDatum {
  label: string;
  value: number;
}

interface ChartSpec {
  type?: ChartType;
  title?: string;
  unit?: string;
  data: ChartDatum[];
}

const MONO_PALETTE = [
  "#f5f5f5",
  "#c4c4c4",
  "#9a9a9a",
  "#737373",
  "#525252",
  "#3d3d3d",
];

const VALID_TYPES = new Set<ChartType>([
  "bar",
  "line",
  "area",
  "pie",
  "donut",
  "scatter",
  "radar",
]);

export function parseChartSpec(raw: string): ChartSpec | null {
  try {
    const obj = JSON.parse(raw) as Partial<ChartSpec>;
    if (!obj || !Array.isArray(obj.data) || obj.data.length === 0) return null;
    const data: ChartDatum[] = [];
    for (const item of obj.data) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.label === "string" &&
        typeof item.value === "number" &&
        Number.isFinite(item.value)
      ) {
        data.push({ label: item.label, value: item.value });
      }
    }
    if (data.length === 0) return null;
    const t = typeof obj.type === "string" && VALID_TYPES.has(obj.type as ChartType)
      ? (obj.type as ChartType)
      : "bar";
    return {
      type: t,
      title: typeof obj.title === "string" ? obj.title : undefined,
      unit: typeof obj.unit === "string" ? obj.unit : "",
      data,
    };
  } catch {
    return null;
  }
}

const tooltipStyle = {
  backgroundColor: "#141414",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "8px",
  fontSize: "12px",
  color: "#f5f5f5",
};

function ChatChartInner({ spec }: { spec: ChartSpec }) {
  const { data, type = "bar", title, unit = "" } = spec;
  const fmt = (v: unknown) => `${v}${unit}`;

  return (
    <div className="my-2 rounded-xl border border-white/[0.08] bg-surface-secondary/50 p-4">
      {title && (
        <div className="mb-3 font-title text-[13px] font-medium text-text-primary">{title}</div>
      )}
      <div className="w-full h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          {type === "pie" || type === "donut" ? (
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="label"
                cx="50%"
                cy="50%"
                innerRadius={type === "donut" ? 52 : 0}
                outerRadius={82}
                paddingAngle={2}
                stroke="#111111"
                strokeWidth={1.5}
                isAnimationActive={false}
              >
                {data.map((_d, i) => (
                  <Cell key={i} fill={MONO_PALETTE[i % MONO_PALETTE.length]} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(v), "Value"]} />
              <Legend
                wrapperStyle={{ fontSize: "11px", color: "#a3a3a3" }}
                formatter={(value) => <span className="text-text-secondary">{value}</span>}
              />
            </PieChart>
          ) : type === "line" ? (
            <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} />
              <YAxis stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} width={46} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(v), "Value"]} />
              <Line
                type="monotone"
                dataKey="value"
                stroke="#f5f5f5"
                strokeWidth={2}
                dot={{ r: 4, fill: "#f5f5f5" }}
                activeDot={{ r: 6 }}
                isAnimationActive={false}
              />
            </LineChart>
          ) : type === "area" ? (
            <AreaChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} />
              <YAxis stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} width={46} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(v), "Value"]} />
              <Area
                type="monotone"
                dataKey="value"
                stroke="#f5f5f5"
                fill="rgba(245,245,245,0.16)"
                strokeWidth={2}
                isAnimationActive={false}
              />
            </AreaChart>
          ) : type === "radar" ? (
            <RadarChart data={data} cx="50%" cy="50%" outerRadius="72%">
              <PolarGrid stroke="rgba(255,255,255,0.12)" />
              <PolarAngleAxis dataKey="label" tick={{ fontSize: 11, fill: "#a3a3a3" }} />
              <Radar
                dataKey="value"
                stroke="#f5f5f5"
                fill="rgba(245,245,245,0.22)"
                strokeWidth={2}
                isAnimationActive={false}
              />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [fmt(v), "Value"]} />
            </RadarChart>
          ) : type === "scatter" ? (
            <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
              <XAxis dataKey="label" name="Label" stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} />
              <YAxis dataKey="value" name="Value" stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} width={46} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ strokeDasharray: "3 3" }} />
              <Scatter data={data} fill="#f5f5f5" isAnimationActive={false} />
            </ScatterChart>
          ) : (
            <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} />
              <YAxis stroke="#737373" tick={{ fontSize: 11, fill: "#a3a3a3" }} width={46} />
              <Tooltip
                contentStyle={tooltipStyle}
                cursor={{ fill: "rgba(255,255,255,0.04)" }}
                formatter={(v) => [fmt(v), "Value"]}
              />
              <Bar dataKey="value" fill="#f5f5f5" radius={[5, 5, 0, 0]} maxBarSize={56} isAnimationActive={false} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export const ChatChart = memo(
  ChatChartInner,
  (prev, next) => JSON.stringify(prev.spec) === JSON.stringify(next.spec),
);
