import { type Caso, rng } from "../_test.ts";

function grande(): string[] {
  const r = rng(505);
  const n = 600;
  const filas: string[] = [];
  for (let f = 0; f < n; f++) {
    let fila = "";
    for (let c = 0; c < n; c++) fila += r() < 0.28 ? "#" : ".";
    filas.push(fila);
  }
  filas[0] = "S" + filas[0].slice(1);
  filas[n - 1] = filas[n - 1].slice(0, n - 1) + "E";
  return filas;
}

export const casos: Caso[] = [
  {
    nombre: "ejemplo del enunciado",
    args: [["S.#.", "..#.", "#...", "..#E"]],
    esperado: 6,
  },
  { nombre: "S al lado de E", args: [["SE"]], esperado: 1 },
  { nombre: "sin camino", args: [["S#.", "##.", "..E"]], esperado: -1 },
  {
    nombre: "hay que rodear una pared",
    args: [["S....", "####.", ".....", ".####", "....E"]],
    esperado: 16,
  },
  { nombre: "una sola columna", args: [["S", ".", ".", "E"]], esperado: 3 },
  { nombre: "caso grande: grilla de 600 x 600", args: [grande()], esperado: 1198, oculto: true },
];
