import { correr } from "../_test.ts";
import { casos } from "../casos/05.ts";

// Solución 05. BFS desde S; la primera vez que se llega a E es el camino más corto. O(filas * columnas).
export function pasosMinimos(mapa: string[]): number {
  const filas = mapa.length;
  if (filas === 0) return -1;
  const cols = mapa[0].length;
  const dist = new Int32Array(filas * cols).fill(-1);
  const cola = new Int32Array(filas * cols);
  let cabeza = 0;
  let cola_fin = 0;
  for (let f = 0; f < filas; f++) {
    const c = mapa[f].indexOf("S");
    if (c !== -1) {
      dist[f * cols + c] = 0;
      cola[cola_fin++] = f * cols + c;
    }
  }
  const df = [1, -1, 0, 0];
  const dc = [0, 0, 1, -1];
  while (cabeza < cola_fin) {
    const actual = cola[cabeza++]; // índice en vez de shift(): shift es O(n)
    const f = Math.floor(actual / cols);
    const c = actual % cols;
    if (mapa[f][c] === "E") return dist[actual];
    for (let d = 0; d < 4; d++) {
      const nf = f + df[d];
      const nc = c + dc[d];
      if (nf < 0 || nf >= filas || nc < 0 || nc >= cols) continue;
      const idx = nf * cols + nc;
      if (mapa[nf][nc] === "#" || dist[idx] !== -1) continue;
      dist[idx] = dist[actual] + 1;
      cola[cola_fin++] = idx;
    }
  }
  return -1;
}

correr("Solución 05", pasosMinimos, casos);
