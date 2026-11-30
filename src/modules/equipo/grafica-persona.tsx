"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface SerieGrafica {
  clave: string;
  etiqueta: string;
  color: string;
}

/** Barras de los últimos 6 meses de una persona (una barra por cifra). */
export function GraficaPersona({
  datos,
  series,
}: {
  datos: Array<Record<string, string | number>>;
  series: SerieGrafica[];
}) {
  return (
    <div className="h-64 w-full sm:h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={datos} margin={{ top: 10, right: 4, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="mes" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} />
          <YAxis
            stroke="var(--muted-foreground)"
            fontSize={12}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.4 }}
            contentStyle={{
              background: "var(--card)",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              fontSize: 13,
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s) => (
            <Bar
              key={s.clave}
              dataKey={s.clave}
              name={s.etiqueta}
              fill={s.color}
              radius={[6, 6, 0, 0]}
              maxBarSize={28}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
