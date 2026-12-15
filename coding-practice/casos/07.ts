import { type Caso, rng } from "../_test.ts";

function grande(): [string[], [string, string][]] {
  const r = rng(707);
  const n = 5000;
  const nombres = Array.from({ length: n }, (_, i) => "svc-" + i.toString(36).padStart(4, "0"));
  // Mezclar para que el orden alfabético no coincida con el orden de dependencias.
  const orden = [...nombres];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [orden[i], orden[j]] = [orden[j], orden[i]];
  }
  const deps: [string, string][] = [];
  for (let i = 1; i < n; i++) {
    const cuantas = Math.floor(r() * 3);
    for (let k = 0; k < cuantas; k++) {
      const j = Math.floor(r() * i);
      deps.push([orden[i], orden[j]]); // solo depende de anteriores: no hay ciclos
    }
  }
  return [nombres, deps];
}

const [svcs, deps] = grande();

export const casos: Caso[] = [
  {
    nombre: "ejemplo del enunciado",
    args: [["api", "db", "cache", "web"], [["api", "db"], ["api", "cache"], ["web", "api"]]],
    esperado: ["cache", "db", "api", "web"],
  },
  { nombre: "sin dependencias: orden alfabético", args: [["zeta", "alfa", "mu"], []], esperado: ["alfa", "mu", "zeta"] },
  { nombre: "ciclo", args: [["a", "b", "c"], [["a", "b"], ["b", "c"], ["c", "a"]]], esperado: [] },
  {
    nombre: "se habilita uno alfabéticamente menor a mitad de camino",
    args: [["b", "a", "c"], [["a", "c"]]],
    esperado: ["b", "c", "a"],
  },
  { nombre: "dependencia repetida", args: [["x", "y"], [["x", "y"], ["x", "y"]]], esperado: ["y", "x"] },
  { nombre: "caso grande: 5.000 servicios", args: [svcs, deps], esperado: { huella: "4676a679" }, oculto: true },
];
