/** Utilidades de texto para los repartos compartidos (vista Por persona). */

const gcd = (a: number, b: number): number => {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
};

/**
 * Parte que le toca a cada persona de un grupo: unidades / personas.
 * Con unidades enteras NO se simplifica (2 unidades entre 6 = "2/6").
 * Con unidades con decimales hay que reducir para que sea legible.
 * Si sale un número entero, se devuelve sin fracción ("1").
 */
export const fractionTerm = (units: number, people: number): string => {
  if (people <= 0) return '0';
  if (Number.isInteger(units)) {
    return units % people === 0 ? String(units / people) : `${units}/${people}`;
  }
  const num = Math.round(units * 100);
  const den = 100 * people;
  const g = gcd(num, den);
  const n = num / g;
  const d = den / g;
  return d === 1 ? String(n) : `${n}/${d}`;
};

/** "1 ud" si es exactamente 1; en cualquier otro caso "uds". */
export const withUnitsSuffix = (text: string): string => (text === '1' ? '1 ud' : `${text} uds`);

/**
 * Texto con quién comparte, con tantos nombres como quepan en `budget` caracteres:
 * "Con Luis y Marta", "Con Pepi, Paco y 1 más", "Con Luis y 3 más", "Con 5 más".
 */
export const summarizeNames = (names: string[], budget = 22): string => {
  const n = names.length;
  if (n === 0) return 'Sin nadie más';
  if (n === 1) return `Con ${names[0]}`;
  const candidates: string[] = [];
  if (n <= 3) candidates.push(`Con ${names.slice(0, -1).join(', ')} y ${names[n - 1]}`);
  for (let k = Math.min(2, n - 1); k >= 1; k--) {
    const shown = names.slice(0, k);
    const rest = n - k;
    candidates.push(
      k === 1 ? `Con ${shown[0]} y ${rest} más` : `Con ${shown.join(', ')} y ${rest} más`
    );
  }
  candidates.push(`Con ${n} más`);
  return candidates.find(c => c.length <= budget) ?? candidates[candidates.length - 1];
};

/** Inicial en mayúscula para los círculos. */
export const initialOf = (name: string): string => (name.trim().charAt(0) || '?').toUpperCase();
