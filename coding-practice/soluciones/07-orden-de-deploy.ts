import { correr } from "../_test.ts";
import { casos } from "../casos/07.ts";

// Solución 07. Orden topológico (Kahn) eligiendo siempre el disponible alfabéticamente menor.
// Con un array ordenado alcanza para estos tamaños; con un heap sería O((n + e) log n).
export function ordenDeDeploy(servicios: string[], dependencias: [string, string][]): string[] {
  const pendientes = new Map<string, number>();
  const habilita = new Map<string, string[]>();
  for (const s of servicios) {
    pendientes.set(s, 0);
    habilita.set(s, []);
  }
  for (const [a, b] of dependencias) {
    // a depende de b: b tiene que ir antes y "habilita" a a.
    pendientes.set(a, pendientes.get(a)! + 1);
    habilita.get(b)!.push(a);
  }
  const disponibles = servicios.filter((s) => pendientes.get(s) === 0).sort().reverse(); // el menor queda al final
  const orden: string[] = [];
  while (disponibles.length > 0) {
    const s = disponibles.pop()!;
    orden.push(s);
    for (const siguiente of habilita.get(s)!) {
      const resto = pendientes.get(siguiente)! - 1;
      pendientes.set(siguiente, resto);
      if (resto === 0) {
        // Insertar manteniendo el orden descendente (búsqueda binaria).
        let lo = 0;
        let hi = disponibles.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (disponibles[mid] > siguiente) lo = mid + 1;
          else hi = mid;
        }
        disponibles.splice(lo, 0, siguiente);
      }
    }
  }
  return orden.length === servicios.length ? orden : [];
}

correr("Solución 07", ordenDeDeploy, casos);
