import { type Caso, rng } from "../_test.ts";

function grande(): [string, number][] {
  const r = rng(101);
  const tx: [string, number][] = [];
  for (let i = 0; i < 200_000; i++) {
    const usuario = "u" + Math.floor(r() * 5000).toString().padStart(4, "0");
    const monto = Math.floor(r() * 200) - 20; // hay reembolsos (negativos)
    tx.push([usuario, monto]);
  }
  return tx;
}

export const casos: Caso[] = [
  { nombre: "ejemplo del enunciado", args: [[["ana", 50], ["beto", 30], ["ana", 20], ["caro", 70], ["beto", 45]], 2], esperado: ["beto", "ana"] },
  { nombre: "empate: va primero el nombre alfabéticamente menor", args: [[["zoe", 10], ["ana", 10], ["luis", 5]], 2], esperado: ["ana", "zoe"] },
  { nombre: "k mayor que la cantidad de usuarios", args: [[["a", 1], ["b", 2]], 5], esperado: ["b", "a"] },
  { nombre: "reembolsos (montos negativos)", args: [[["a", 100], ["b", 60], ["a", -50]], 1], esperado: ["b"] },
  { nombre: "sin transacciones", args: [[], 3], esperado: [] },
  { nombre: "caso grande: 200.000 transacciones", args: [grande(), 10], esperado: { huella: "79abdb6d" }, oculto: true },
];
