/*
Ejercicio 07 · Orden de deploy                          (grafos: orden topológico)

Tenés una lista de servicios y dependencias [a, b] que significan "a depende de b",
o sea, b se tiene que deployar antes que a. Escribí ordenDeDeploy(servicios,
dependencias) que devuelva un orden válido para deployar todos los servicios.

- Si en algún momento hay varios servicios listos para deployar, elegí siempre el
  alfabéticamente menor (así la respuesta es única).
- Si hay un ciclo y no existe orden posible, devolvé [].
- Puede haber dependencias repetidas.

Ejemplo:
  servicios = ["api", "db", "cache", "web"]
  dependencias = [["api", "db"], ["api", "cache"], ["web", "api"]]
  ->  ["cache", "db", "api", "web"]

Restricciones: hasta 5.000 servicios y 10.000 dependencias.

Cómo correrlo:  node ejercicios/07-orden-de-deploy.ts   (o: npx tsx ejercicios/07-orden-de-deploy.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/07.ts";

export function ordenDeDeploy(servicios: string[], dependencias: [string, string][]): string[] {
  // Escribí tu solución acá.
  return [];
}

correr("Ejercicio 07", ordenDeDeploy, casos);
