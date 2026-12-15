/*
Ejercicio 09 · Contar rachas con suma exacta              (sumas prefijas + hash map)

Tenés las variaciones diarias del saldo de una cuenta (pueden ser negativas) y un
número k. Escribí contarRachas(variaciones, k) que devuelva cuántos subarrays
contiguos suman exactamente k.

Ejemplo:
  variaciones = [1, 2, 3, -2, 2], k = 3  ->  4
  ([1, 2], [3], [2, 3, -2] y [3, -2, 2])

Restricciones: hasta 200.000 valores entre -10 y 10.

Cómo correrlo:  node ejercicios/09-contar-rachas.ts   (o: npx tsx ejercicios/09-contar-rachas.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/09.ts";

export function contarRachas(variaciones: number[], k: number): number {
  // Escribí tu solución acá.
  return 0;
}

correr("Ejercicio 09", contarRachas, casos);
