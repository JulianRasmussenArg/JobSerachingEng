import { type Caso, rng } from "../_test.ts";

function grande(): number[] {
  const r = rng(808);
  return Array.from({ length: 100_000 }, () => 1 + Math.floor(r() * 1_000_000_000));
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[3, 6, 7, 11], 8], esperado: 4 },
  { nombre: "una hora por lote", args: [[30, 11, 23, 4, 20], 5], esperado: 30 },
  { nombre: "sobran horas", args: [[30, 11, 23, 4, 20], 6], esperado: 23 },
  { nombre: "muchas horas: capacidad 1", args: [[2, 2, 2], 100], esperado: 1 },
  { nombre: "un solo lote", args: [[1_000_000_000], 2], esperado: 500_000_000 },
  { nombre: "caso grande: 100.000 lotes", args: [grande(), 300_000], esperado: 200312123, oculto: true },
];
