import { type Caso, rng } from "../_test.ts";

function grande(): number[] {
  const r = rng(909);
  return Array.from({ length: 200_000 }, () => Math.floor(r() * 21) - 10);
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[1, 2, 3, -2, 2], 3], esperado: 4 },
  { nombre: "todos iguales", args: [[1, 1, 1], 2], esperado: 2 },
  { nombre: "k = 0 con negativos", args: [[1, -1, 1, -1], 0], esperado: 4 },
  { nombre: "ninguna racha", args: [[5, 5, 5], 3], esperado: 0 },
  { nombre: "array vacío", args: [[], 0], esperado: 0 },
  { nombre: "un solo elemento igual a k", args: [[-4], -4], esperado: 1 },
  { nombre: "caso grande: 200.000 variaciones", args: [grande(), 7], esperado: 9015207, oculto: true },
];
