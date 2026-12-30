export function formatLocalYearMonth(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function clampIsoDate(yearMonth: string, day: number): string {
  const clamped = Math.max(1, Math.min(day, daysInMonth(yearMonth)));
  return `${yearMonth}-${String(clamped).padStart(2, '0')}`;
}
