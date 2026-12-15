import { type Caso, rng } from "../_test.ts";

function grande(): number[] {
  const r = rng(1010);
  const ts: number[] = [];
  let t = 0;
  for (let i = 0; i < 200_000; i++) {
    t += r() < 0.7 ? 0 : 1 + Math.floor(r() * 3);
    ts.push(t);
  }
  return ts;
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[1, 1, 2, 3, 4, 11], 3, 10], esperado: [3, 4] },
  { nombre: "todo aceptado", args: [[1, 5, 10, 20], 2, 5], esperado: [] },
  { nombre: "los rechazados no cuentan para el límite", args: [[0, 0, 0, 5, 5], 2, 5], esperado: [2] },
  { nombre: "borde exacto de la ventana", args: [[0, 10, 10], 1, 10], esperado: [2] },
  { nombre: "límite 1, mismo segundo", args: [[7, 7, 7], 1, 1], esperado: [1, 2] },
  { nombre: "sin pedidos", args: [[], 5, 10], esperado: [] },
  { nombre: "caso grande: 200.000 pedidos", args: [grande(), 50, 30], esperado: { huella: "4e48ec18" }, oculto: true },
];
