// Pi amounts use 7 decimal places, like Stellar. All math here is done in
// whole "units" (1 Pi = 10,000,000 units) with BigInt, so nothing is lost to
// floating-point rounding.

export const UNITS = 10_000_000n;
const MAX_UNITS = 1_000_000n * UNITS; // 1,000,000 Pi per invoice, a sanity cap

export function parseAmount(input) {
  const s = String(input ?? '').trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const units = BigInt(whole) * UNITS + BigInt((frac + '0000000').slice(0, 7));
  if (units <= 0n || units > MAX_UNITS) return null;
  return units;
}

export function formatAmount(units) {
  const u = BigInt(units);
  const whole = u / UNITS;
  const frac = (u % UNITS).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

// Fee in units: max(minFee, amount * percent / 100), never more than the amount.
export function computeFee(amountUnits, feePercent, minFee) {
  const pctUnits = parseAmount(String(feePercent)) ?? 0n; // percent with up to 7 decimals
  const byPercent = (amountUnits * pctUnits) / (100n * UNITS);
  const min = parseAmount(String(minFee)) ?? 0n;
  let fee = byPercent > min ? byPercent : min;
  if (fee > amountUnits) fee = amountUnits;
  return fee;
}

// Pi API returns amounts as JSON numbers. Compare them safely with our units.
export function numberToUnits(n) {
  if (typeof n !== 'number' || !isFinite(n) || n <= 0) return null;
  return parseAmount(n.toFixed(7));
}

// Like parseAmount but allows zero (for running totals).
export function parseTotal(s) {
  const t = String(s ?? '0').trim();
  if (t === '0' || t === '') return 0n;
  return parseAmount(t) ?? 0n;
}
