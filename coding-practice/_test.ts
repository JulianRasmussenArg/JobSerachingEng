// Mini runner de pruebas. No hace falta tocar este archivo.
export type Caso = { nombre: string; args: unknown[]; esperado: unknown; oculto?: boolean };

// Huella corta de un resultado, para comparar resultados grandes sin escribirlos enteros.
export function huella(valor: unknown): string {
  const texto = JSON.stringify(valor) ?? "undefined";
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

function igual(obtenido: unknown, esperado: unknown): boolean {
  if (esperado && typeof esperado === "object" && "huella" in esperado) {
    return huella(obtenido) === (esperado as { huella: string }).huella;
  }
  return JSON.stringify(obtenido) === JSON.stringify(esperado);
}

export function correr(titulo: string, fn: (...args: any[]) => unknown, casos: Caso[]): void {
  console.log(`\n=== ${titulo} ===`);
  let ok = 0;
  for (const c of casos) {
    // Copia los argumentos para que la función no modifique los casos.
    const args = structuredClone(c.args);
    const t0 = performance.now();
    let obtenido: unknown;
    let error: string | null = null;
    try {
      obtenido = fn(...args);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const ms = performance.now() - t0;
    const lento = ms > 1000;
    const paso = error === null && igual(obtenido, c.esperado) && !lento;
    if (paso) ok++;
    const marca = paso ? "OK  " : "FALLA";
    let detalle = "";
    if (!paso) {
      if (error) detalle = ` -> error: ${error}`;
      else if (lento) detalle = ` -> demasiado lento (${ms.toFixed(0)} ms, límite 1000 ms)`;
      else if (c.oculto) detalle = " -> resultado incorrecto (caso grande, no se muestra)";
      else detalle = ` -> esperado ${JSON.stringify(c.esperado)}, obtenido ${JSON.stringify(obtenido)}`;
    }
    console.log(`${marca} ${c.nombre} (${ms.toFixed(1)} ms)${detalle}`);
  }
  console.log(`\nResultado: ${ok}/${casos.length} casos${ok === casos.length ? " ✔" : ""}`);
}

// Generador pseudoaleatorio determinístico para los casos grandes.
export function rng(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
