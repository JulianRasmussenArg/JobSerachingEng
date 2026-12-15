import { correr } from "../_test.ts";
import { casos } from "../casos/01.ts";

// Solución 01. Hash map para acumular + sort con desempate. O(n + u log u).
export function topUsuarios(transacciones: [string, number][], k: number): string[] {
  const totales = new Map<string, number>();
  for (const [usuario, monto] of transacciones) {
    totales.set(usuario, (totales.get(usuario) ?? 0) + monto);
  }
  return [...totales.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, k)
    .map(([usuario]) => usuario);
}

correr("Solución 01", topUsuarios, casos);
