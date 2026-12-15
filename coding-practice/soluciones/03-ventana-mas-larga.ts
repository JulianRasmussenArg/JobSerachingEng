import { correr } from "../_test.ts";
import { casos } from "../casos/03.ts";

// Solución 03. Ventana deslizante con dos punteros (todos los montos son positivos). O(n).
export function ventanaMasLarga(montos: number[], limite: number): number {
  let mejor = 0;
  let suma = 0;
  let izq = 0;
  for (let der = 0; der < montos.length; der++) {
    suma += montos[der];
    while (suma > limite && izq <= der) {
      suma -= montos[izq];
      izq++;
    }
    mejor = Math.max(mejor, der - izq + 1);
  }
  return mejor;
}

correr("Solución 03", ventanaMasLarga, casos);
