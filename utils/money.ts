/**
 * Redondeo de importes por persona.
 *
 * Regla: lo que paga una persona es la suma de sus productos SIN redondear,
 * y solo esa suma final se redondea, siempre hacia arriba, al segundo decimal.
 * Después, los importes por producto se ajustan a céntimos para que su suma
 * coincida exactamente con ese total (método del mayor resto).
 */

/** Margen para que 12,340000000001 (error de coma flotante) no suba a 12,35. */
const EPS = 1e-6;

/** Céntimos enteros de un importe, redondeando siempre hacia arriba. */
export const ceilToCents = (value: number): number =>
  // "+ 0" convierte el -0 (que sale de redondear hacia arriba un 0 menos el margen) en 0.
  Math.ceil(Math.round(value * 1e6) / 1e4 - EPS) + 0;

/** 12.341 -> 12.35 ; 12.34 -> 12.34 */
export const ceilMoney = (value: number): number => ceilToCents(value) / 100;

/**
 * Recibe los importes exactos de cada producto de una persona y devuelve:
 *  - total: la suma redondeada hacia arriba al céntimo
 *  - amounts: cada importe con dos decimales, de modo que su suma es exactamente total
 */
export function settleAmounts(raw: number[]): { total: number; amounts: number[] } {
  const sum = raw.reduce((s, v) => s + v, 0);
  const totalCents = ceilToCents(sum);
  const cents = raw.map((v) => Math.floor(Math.round(v * 1e6) / 1e4 + EPS));
  let missing = totalCents - cents.reduce((s, c) => s + c, 0);
  const order = raw
    .map((v, i) => ({ i, frac: v * 100 - cents[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; missing > 0 && order.length > 0; k = (k + 1) % order.length) {
    cents[order[k].i] += 1;
    missing -= 1;
  }
  return { total: totalCents / 100, amounts: cents.map((c) => c / 100) };
}

/**
 * Aplica la regla a todas las personas de un ticket.
 * Modifica `totals` y los `amount` de cada producto (en el mismo orden de la lista).
 */
export function settlePersonTotals(
  totals: Record<string, number>,
  itemsByPerson: Record<string, { amount: number }[]>
): void {
  Object.keys(totals).forEach((pid) => {
    const items = itemsByPerson[pid] || [];
    const raw = items.length > 0 ? items.map((i) => i.amount) : [totals[pid] || 0];
    const { total, amounts } = settleAmounts(raw);
    totals[pid] = total;
    if (items.length > 0) items.forEach((it, idx) => (it.amount = amounts[idx]));
  });
}

/** ¿El total de una persona ha subido al redondear? (importe exacto frente al ya ajustado) */
export const isRoundedUp = (exact: number, settled: number): boolean =>
  settled * 100 - exact * 100 > 1e-4;
