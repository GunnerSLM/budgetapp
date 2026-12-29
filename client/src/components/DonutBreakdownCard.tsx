import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCents } from '@budgetapp/shared';
import {
  OTHER_SLICE_KEY,
  buildDonutRingSlices,
  type DonutBreakdownItem,
  type DonutRingSlice,
} from '../lib/donutChart';
import { Card } from './ui';

export interface DonutBreakdownCardProps {
  title: string;
  subtitle?: string;
  centerLabel: string;
  totalCents: number;
  items: readonly DonutBreakdownItem[];
  currency: string;
  locale: string;
  emptyMessage: string;
  emptySubtext?: string;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  footnote?: string;
  headerAction?: React.ReactNode;
  isCompact?: boolean;
  layout?: 'stacked' | 'split';
}

export function DonutBreakdownCard({
  title,
  subtitle,
  centerLabel,
  totalCents,
  items,
  currency,
  locale,
  emptyMessage,
  emptySubtext,
  selectedKey: controlledSelectedKey,
  onSelectKey,
  footnote,
  headerAction,
  isCompact,
  layout = 'split',
}: DonutBreakdownCardProps) {
  const [detectedCompact, setDetectedCompact] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false,
  );
  const [internalSelectedKey, setInternalSelectedKey] = useState<string | null>(null);
  const [otherHighlighted, setOtherHighlighted] = useState(false);

  useEffect(() => {
    if (isCompact !== undefined) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setDetectedCompact(e.matches);
    setDetectedCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [isCompact]);

  const effectiveCompact = isCompact ?? detectedCompact;

  const isControlled = controlledSelectedKey !== undefined;
  const activeKey = isControlled ? controlledSelectedKey : internalSelectedKey;

  const ringSlices = useMemo(() => buildDonutRingSlices(items), [items]);
  const otherSlice = useMemo(() => ringSlices.find((s) => s.isOther) ?? null, [ringSlices]);
  const otherMemberKeySet = useMemo(
    () => new Set(otherSlice?.memberKeys ?? []),
    [otherSlice],
  );

  const selectedItem = useMemo(
    () => (activeKey ? items.find((item) => item.key === activeKey) ?? null : null),
    [items, activeKey],
  );

  const isOtherSelected = otherHighlighted || activeKey === OTHER_SLICE_KEY;

  const handleSelectItem = (key: string) => {
    setOtherHighlighted(false);
    if (onSelectKey) {
      onSelectKey(key);
    } else {
      setInternalSelectedKey((prev) => (prev === key ? null : key));
    }
  };

  const handleSelectSlice = (slice: DonutRingSlice) => {
    if (slice.isOther) {
      setOtherHighlighted((prev) => !prev);
      if (!isControlled) {
        setInternalSelectedKey(null);
      }
      return;
    }
    handleSelectItem(slice.key);
  };

  const innerRadius = effectiveCompact ? 54 : 62;
  const outerRadius = effectiveCompact ? 84 : 94;
  const isEmpty = ringSlices.length === 0;

  return (
    <Card className="p-4 sm:p-6 min-w-0 flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
        </div>
        {headerAction && <div className="shrink-0">{headerAction}</div>}
      </div>

      {isEmpty ? (
        <div className="mt-5 flex flex-col items-center justify-center py-6 text-center">
          <div
            aria-hidden="true"
            className="h-32 w-32 rounded-full border-[14px] border-border-soft/70 flex items-center justify-center"
          >
            <span className="text-xs font-medium tabular-nums text-ink-muted">
              {formatCents(0, currency, locale)}
            </span>
          </div>
          <p className="mt-4 text-sm font-medium text-ink">{emptyMessage}</p>
          {emptySubtext && <p className="mt-1 text-xs text-ink-muted">{emptySubtext}</p>}
        </div>
      ) : (
        <div
          className={
            layout === 'split'
              ? 'mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-center'
              : 'mt-4 flex flex-col gap-4'
          }
        >
          {/* Donut Ring */}
          <div className={layout === 'split' ? 'lg:col-span-5 flex flex-col items-center' : 'flex flex-col items-center'}>
            <div className="relative h-[210px] sm:h-[224px] min-h-[210px] w-full shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={ringSlices}
                    dataKey="amountCents"
                    nameKey="label"
                    cx="50%"
                    cy="50%"
                    innerRadius={innerRadius}
                    outerRadius={outerRadius}
                    paddingAngle={2}
                    stroke="none"
                    onClick={(_data, index) => {
                      const slice = ringSlices[index];
                      if (slice) handleSelectSlice(slice);
                    }}
                    className="cursor-pointer outline-none"
                  >
                    {ringSlices.map((slice) => {
                      const hasSelection = Boolean(selectedItem) || isOtherSelected;
                      const isSliceSelected = slice.isOther
                        ? isOtherSelected || (selectedItem !== null && otherMemberKeySet.has(selectedItem.key))
                        : selectedItem?.key === slice.key;
                      return (
                        <Cell
                          key={slice.key}
                          fill={slice.color}
                          opacity={!hasSelection || isSliceSelected ? 1 : 0.45}
                        />
                      );
                    })}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const slice = payload[0].payload as DonutRingSlice;
                      return (
                        <div className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-xs shadow-lg">
                          <div className="font-semibold text-ink">
                            {slice.isOther
                              ? `Other (${slice.memberKeys.length} categories)`
                              : slice.label}
                          </div>
                          <div className="mt-0.5 tabular-nums text-ink-muted">
                            {formatCents(slice.amountCents, currency, locale)} ({slice.sharePct}%)
                          </div>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                <span className="text-[11px] font-medium text-ink-muted">{centerLabel}</span>
                <span className="max-w-[96px] sm:max-w-[108px] truncate text-sm font-semibold tabular-nums text-ink">
                  {formatCents(totalCents, currency, locale)}
                </span>
              </div>
            </div>
          </div>

          {/* Companion Ranked List & Selection Bar */}
          <div className={layout === 'split' ? 'lg:col-span-7 min-w-0 flex flex-col gap-3' : 'min-w-0 flex flex-col gap-3'}>
            {isOtherSelected && otherSlice && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border-soft bg-surface-subtle/70 px-3.5 py-2 text-xs">
                <span className="text-ink-muted">
                  Showing <span className="font-medium text-ink">{otherSlice.memberKeys.length} grouped categories</span> in Other — select any row below to inspect.
                </span>
              </div>
            )}

            {selectedItem && !isOtherSelected && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-surface-subtle/70 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: selectedItem.color }}
                  />
                  <span className="font-medium text-ink truncate">{selectedItem.label}</span>
                  <span className="tabular-nums text-ink-muted">
                    {formatCents(selectedItem.amountCents, currency, locale)} ({selectedItem.sharePct}%)
                  </span>
                </div>
                {selectedItem.drilldownHref && (
                  <Link
                    to={selectedItem.drilldownHref}
                    className="inline-flex items-center gap-1 font-medium text-sage hover:underline shrink-0"
                  >
                    View transactions
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            )}

            <div className="divide-y divide-border-soft max-h-[280px] overflow-y-auto rounded-xl border border-border-soft">
              {items.map((item) => {
                const isSelected = selectedItem?.key === item.key && !isOtherSelected;
                const isTailHighlighted = isOtherSelected && otherMemberKeySet.has(item.key);
                const barPct = Math.max(2, Math.min(100, item.sharePct));
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectItem(item.key)}
                    className={`w-full min-h-[44px] px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      isSelected || isTailHighlighted
                        ? 'bg-surface-subtle/90'
                        : 'hover:bg-surface-subtle/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="font-medium text-ink truncate">{item.label}</span>
                        {item.sublabel && (
                          <span className="hidden sm:inline text-xs text-ink-muted truncate">
                            {item.sublabel}
                          </span>
                        )}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <span className="font-semibold text-ink">
                          {formatCents(item.amountCents, currency, locale)}
                        </span>
                        <span className="ml-2 text-xs text-ink-muted">{item.sharePct}%</span>
                      </div>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${barPct}%`, backgroundColor: item.color }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {footnote && (
        <p className="mt-3 text-xs text-ink-muted">{footnote}</p>
      )}
    </Card>
  );
}
