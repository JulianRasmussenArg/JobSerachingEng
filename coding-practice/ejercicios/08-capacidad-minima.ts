/*
Ejercicio 08 · Capacidad mínima de procesamiento        (búsqueda binaria sobre la respuesta)

Un worker procesa lotes de pedidos. Con capacidad C, en cada hora procesa hasta C
pedidos de un único lote (si el lote termina antes, el resto de esa hora no se usa).
Escribí capacidadMinima(lotes, horas) que devuelva el menor C entero que permite
procesar todos los lotes en horas horas o menos.
Se garantiza que horas >= lotes.length.

Ejemplo:
  lotes = [3, 6, 7, 11], horas = 8  ->  4
  (con C = 4: 1 + 2 + 2 + 3 = 8 horas; con C = 3: 1 + 2 + 3 + 4 = 10, no alcanza)

Restricciones: hasta 100.000 lotes; cada lote hasta 1.000.000.000 pedidos.

Cómo correrlo:  node ejercicios/08-capacidad-minima.ts   (o: npx tsx ejercicios/08-capacidad-minima.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/08.ts";

export function capacidadMinima(lotes: number[], horas: number): number {
  // Escribí tu solución acá.
  return 0;
}

correr("Ejercicio 08", capacidadMinima, casos);
