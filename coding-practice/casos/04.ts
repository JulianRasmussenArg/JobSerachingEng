import { type Caso, rng } from "../_test.ts";

function grande(): [number, number][] {
  const r = rng(404);
  return Array.from({ length: 100_000 }, () => {
    const a = Math.floor(r() * 10_000_000);
    return [a, a + 1 + Math.floor(r() * 80)] as [number, number];
  });
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[[10, 20], [15, 30], [50, 60]], 0, 100], esperado: 70 },
  { nombre: "sin mantenimientos", args: [[], 0, 100], esperado: 100 },
  { nombre: "mantenimientos fuera del rango", args: [[[0, 10], [200, 300]], 50, 100], esperado: 50 },
  { nombre: "mantenimiento que pisa los bordes", args: [[[0, 60], [90, 150]], 50, 100], esperado: 30 },
  { nombre: "intervalos que se tocan", args: [[[10, 20], [20, 30]], 0, 40], esperado: 20 },
  { nombre: "uno contiene a otro", args: [[[10, 50], [20, 30]], 0, 60], esperado: 20 },
  { nombre: "desordenados", args: [[[70, 80], [5, 10], [8, 12]], 0, 100], esperado: 83 },
  { nombre: "todo ocupado", args: [[[0, 1000]], 100, 200], esperado: 0 },
  { nombre: "caso grande: 100.000 mantenimientos", args: [grande(), 1_000_000, 9_000_000], esperado: 5337901, oculto: true },
];
