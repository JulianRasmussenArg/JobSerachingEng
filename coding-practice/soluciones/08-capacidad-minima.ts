import { correr } from "../_test.ts";
import { casos } from "../casos/08.ts";

// Solución 08. Búsqueda binaria sobre la respuesta: si C alcanza, cualquier C mayor también. O(n log max).
export function capacidadMinima(lotes: number[], horas: number): number {
  let lo = 1;
  let hi = Math.max(...lotes);
  const alcanza = (c: number): boolean => {
    let total = 0;
    for (const l of lotes) {
      total += Math.ceil(l / c);
      if (total > horas) return false;
    }
    return true;
  };
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (alcanza(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

correr("Solución 08", capacidadMinima, casos);
