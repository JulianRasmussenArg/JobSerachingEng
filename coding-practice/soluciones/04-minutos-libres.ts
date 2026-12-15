import { correr } from "../_test.ts";
import { casos } from "../casos/04.ts";

// Solución 04. Recortar al rango, ordenar por inicio y fusionar. O(n log n).
export function minutosLibres(mantenimientos: [number, number][], inicio: number, fin: number): number {
  const recortados = mantenimientos
    .map(([a, b]) => [Math.max(a, inicio), Math.min(b, fin)] as [number, number])
    .filter(([a, b]) => a < b)
    .sort((x, y) => x[0] - y[0]);
  let ocupado = 0;
  let actualIni = -Infinity;
  let actualFin = -Infinity;
  for (const [a, b] of recortados) {
    if (a > actualFin) {
      if (actualFin > actualIni) ocupado += actualFin - actualIni;
      actualIni = a;
      actualFin = b;
    } else {
      actualFin = Math.max(actualFin, b);
    }
  }
  if (actualFin > actualIni) ocupado += actualFin - actualIni;
  return fin - inicio - ocupado;
}

correr("Solución 04", minutosLibres, casos);
