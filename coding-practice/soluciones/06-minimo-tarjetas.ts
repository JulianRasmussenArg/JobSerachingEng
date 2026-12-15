import { correr } from "../_test.ts";
import { casos } from "../casos/06.ts";

// Solución 06. Programación dinámica: mejor[m] = mínimo de tarjetas para sumar m. O(monto * denominaciones).
// Ojo: el greedy (agarrar siempre la más grande) falla, por ejemplo con [1, 3, 4] y 6.
export function minimoTarjetas(denominaciones: number[], monto: number): number {
  const INF = Number.MAX_SAFE_INTEGER;
  const mejor = new Array<number>(monto + 1).fill(INF);
  mejor[0] = 0;
  for (let m = 1; m <= monto; m++) {
    for (const d of denominaciones) {
      if (d <= m && mejor[m - d] !== INF && mejor[m - d] + 1 < mejor[m]) {
        mejor[m] = mejor[m - d] + 1;
      }
    }
  }
  return mejor[monto] === INF ? -1 : mejor[monto];
}

correr("Solución 06", minimoTarjetas, casos);
