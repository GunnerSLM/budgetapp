export function BudgetProgressBar({
  spentCents,
  limitCents,
  heightClass = 'h-2',
  label = 'Budget usage',
}: {
  spentCents: number;
  limitCents: number;
  heightClass?: string;
  label?: string;
}) {
  const ratio = limitCents > 0 ? spentCents / limitCents : spentCents > 0 ? 1.5 : 0;
  const pct = Math.max(0, Math.min(100, ratio * 100));

  const barColor =
    ratio > 1
      ? 'bg-terracotta'
      : ratio >= 0.85
        ? 'bg-amber'
        : 'bg-sage';

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={`w-full overflow-hidden rounded-full bg-surface-subtle ${heightClass}`}
    >
      <div
        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
