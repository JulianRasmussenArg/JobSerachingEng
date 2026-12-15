import { correr } from "../_test.ts";
import { casos } from "../casos/09.ts";

// Solución 09. Sumas prefijas + hash map: cuántas veces vi la suma (actual - k). O(n).
// La ventana deslizante NO sirve acá porque hay valores negativos.
export function contarRachas(variaciones: number[], k: number): number {
  const vistas = new Map<number, number>([[0, 1]]);
  let suma = 0;
  let total = 0;
  for (const v of variaciones) {
    suma += v;
    total += vistas.get(suma - k) ?? 0;
    vistas.set(suma, (vistas.get(suma) ?? 0) + 1);
  }
  return total;
}

correr("Solución 09", contarRachas, casos);
