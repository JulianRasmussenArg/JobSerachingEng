/*
Ejercicio 05 · Camino más corto en un depósito                    (BFS en grilla)

El mapa de un depósito es un array de strings de igual largo:
  "S" = inicio, "E" = salida, "." = pasillo libre, "#" = estantería.
Te movés arriba, abajo, izquierda o derecha (no en diagonal), un paso por casilla.
Escribí pasosMinimos(mapa) que devuelva la cantidad mínima de pasos de S a E, o -1 si
no se puede llegar. Hay exactamente una S y una E.

Ejemplo:
  ["S.#.",
   "..#.",
   "#...",
   "..#E"]  ->  6

Restricciones: hasta 600 x 600 casillas.
Tip: usá un índice como cabeza de la cola; array.shift() en un array grande es lento.

Cómo correrlo:  node ejercicios/05-pasos-minimos.ts   (o: npx tsx ejercicios/05-pasos-minimos.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/05.ts";

export function pasosMinimos(mapa: string[]): number {
  // Escribí tu solución acá.
  return -1;
}

correr("Ejercicio 05", pasosMinimos, casos);
