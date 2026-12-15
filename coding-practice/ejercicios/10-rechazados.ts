/*
Ejercicio 10 · Rate limiter                                   (cola / ventana de tiempo)

Llegan pedidos a una API con timestamps en segundos, ordenados de menor a mayor
(puede haber varios en el mismo segundo). Un pedido que llega en t se acepta si la
cantidad de pedidos ACEPTADOS en el intervalo (t - ventana, t] es menor que limite;
si no, se rechaza. Los pedidos rechazados no cuentan para el límite.
Escribí rechazados(timestamps, limite, ventana) que devuelva los índices de los
pedidos rechazados, en orden.

Ejemplo:
  timestamps = [1, 1, 2, 3, 4, 11], limite = 3, ventana = 10  ->  [3, 4]
  (en t = 11 la ventana es (1, 11]: solo cuenta el aceptado en t = 2, así que entra)

Restricciones: hasta 200.000 pedidos.

Cómo correrlo:  node ejercicios/10-rechazados.ts   (o: npx tsx ejercicios/10-rechazados.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/10.ts";

export function rechazados(timestamps: number[], limite: number, ventana: number): number[] {
  // Escribí tu solución acá.
  return [];
}

correr("Ejercicio 10", rechazados, casos);
