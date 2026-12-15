/*
Ejercicio 04 · Minutos sin mantenimiento                  (ordenar + fusionar intervalos)

Cada mantenimiento programado es un intervalo [a, b) en minutos (incluye a, excluye b).
Los intervalos pueden superponerse, tocarse, venir desordenados o salirse del rango.
Escribí minutosLibres(mantenimientos, inicio, fin) que devuelva cuántos minutos del rango
[inicio, fin) no están cubiertos por ningún mantenimiento.

Ejemplo:
  mantenimientos = [[10, 20], [15, 30], [50, 60]], inicio = 0, fin = 100
  ocupado: [10, 30) y [50, 60) = 30 minutos  ->  70

Restricciones: hasta 100.000 intervalos; valores hasta 10.000.000.

Cómo correrlo:  node ejercicios/04-minutos-libres.ts   (o: npx tsx ejercicios/04-minutos-libres.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/04.ts";

export function minutosLibres(mantenimientos: [number, number][], inicio: number, fin: number): number {
  // Escribí tu solución acá.
  return 0;
}

correr("Ejercicio 04", minutosLibres, casos);
