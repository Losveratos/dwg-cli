export function Pie({ anteil }: { anteil: number }) {
    return <span>{Math.round(anteil * 100)} %</span>;
}
