/**
 * Cents → a currency string. Whole-dollar amounts drop the ".00" so a column of
 * prices stays scannable.
 */
export function money(cents: number | null | undefined, currency = 'USD'): string {
  if (cents == null) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
