import { type Caso, rng } from "../_test.ts";

function grande(): number[] {
  const r = rng(303);
  return Array.from({ length: 200_000 }, () => 1 + Math.floor(r() * 1000));
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[2, 1, 5, 1, 1, 3, 2], 7], esperado: 4 },
  { nombre: "todo entra", args: [[1, 2, 3], 10], esperado: 3 },
  { nombre: "ningún monto entra solo", args: [[8, 9, 10], 5], esperado: 0 },
  { nombre: "un solo elemento que entra justo", args: [[5], 5], esperado: 1 },
  { nombre: "array vacío", args: [[], 5], esperado: 0 },
  { nombre: "la mejor ventana está al final", args: [[10, 10, 1, 1, 1, 1], 4], esperado: 4 },
  { nombre: "caso grande: 200.000 montos", args: [grande(), 50_000], esperado: 123, oculto: true },
];
