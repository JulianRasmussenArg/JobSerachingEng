import { correr } from "../_test.ts";
import { casos } from "../casos/10.ts";

// Solución 10. Cola con los timestamps aceptados dentro de la ventana. O(n).
export function rechazados(timestamps: number[], limite: number, ventana: number): number[] {
  const aceptados: number[] = [];
  let cabeza = 0; // índice del más viejo todavía dentro de la ventana
  const resultado: number[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    while (cabeza < aceptados.length && aceptados[cabeza] <= t - ventana) cabeza++;
    if (aceptados.length - cabeza < limite) aceptados.push(t);
    else resultado.push(i);
  }
  return resultado;
}

correr("Solución 10", rechazados, casos);
