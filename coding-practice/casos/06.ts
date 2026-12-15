import type { Caso } from "../_test.ts";

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[5, 10, 25], 40], esperado: 3 },
  { nombre: "el greedy falla acá", args: [[1, 3, 4], 6], esperado: 2 },
  { nombre: "imposible", args: [[5, 10], 7], esperado: -1 },
  { nombre: "monto cero", args: [[5, 10], 0], esperado: 0 },
  { nombre: "una sola denominación", args: [[7], 49], esperado: 7 },
  { nombre: "denominaciones desordenadas", args: [[50, 20, 10], 60], esperado: 2 },
  { nombre: "caso grande: monto 100.000", args: [[7, 13, 29, 41, 97, 101, 199, 250, 333, 500], 99_999], esperado: 201, oculto: true },
];
