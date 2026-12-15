/*
Ejercicio 06 · Mínimo de gift cards                        (programación dinámica)

Una tienda vende gift cards de ciertas denominaciones (podés usar cada una las veces
que quieras). Escribí minimoTarjetas(denominaciones, monto) que devuelva la menor
cantidad de tarjetas cuya suma sea exactamente monto, o -1 si es imposible.
Si monto es 0, la respuesta es 0.

Ejemplos:
  denominaciones = [5, 10, 25], monto = 40  ->  3   (25 + 10 + 5)
  denominaciones = [1, 3, 4],   monto = 6   ->  2   (3 + 3; ojo: 4 + 1 + 1 son 3)
  denominaciones = [5, 10],     monto = 7   ->  -1

Restricciones: hasta 10 denominaciones; monto hasta 100.000.

Cómo correrlo:  node ejercicios/06-minimo-tarjetas.ts   (o: npx tsx ejercicios/06-minimo-tarjetas.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/06.ts";

export function minimoTarjetas(denominaciones: number[], monto: number): number {
  // Escribí tu solución acá.
  return -1;
}

correr("Ejercicio 06", minimoTarjetas, casos);
