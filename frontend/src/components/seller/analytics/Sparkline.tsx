// A tiny trend line for a summary card: the shape of the period, without axes. Decorative; the card says the numbers.
export default function Sparkline({ values }: { values: number[] }) {
  const W = 120;
  const H = 32;
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const y = (v: number) => (max ? H - 3 - (v / max) * (H - 6) : H - 3);
  const x = (i: number) => (i / (values.length - 1)) * W;
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg className="sa-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d={`${line}L${W},${H}L0,${H}Z`} className="sa-spark__area" />
      <path d={line} className="sa-spark__line" />
    </svg>
  );
}
