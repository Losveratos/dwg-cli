import { PieChart, Pie, Cell } from "recharts";

export function Anteile({ daten }: { daten: { name: string; wert: number }[] }) {
    return (
        <PieChart width={400} height={300}>
            <Pie data={daten} dataKey="wert" nameKey="name">
                {daten.map(d => <Cell key={d.name} />)}
            </Pie>
        </PieChart>
    );
}
