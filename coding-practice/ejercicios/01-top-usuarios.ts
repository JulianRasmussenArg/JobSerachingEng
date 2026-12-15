/*
Ejercicio 01 · Top usuarios por monto                      (hash map + ordenamiento)

Una tienda online registra cada compra como un par [usuario, monto]. Un monto negativo es un
reembolso. Escribí topUsuarios(transacciones, k) que devuelva los k usuarios con mayor
monto total acumulado, ordenados de mayor a menor.

- Si dos usuarios tienen el mismo total, va primero el que es alfabéticamente menor.
- Si hay menos de k usuarios, devolvé todos.

Ejemplo:
  transacciones = [["ana", 50], ["beto", 30], ["ana", 20], ["caro", 70], ["beto", 45]], k = 2
  totales: ana 70, beto 75, caro 70  ->  ["beto", "ana"]

Restricciones: hasta 200.000 transacciones y 5.000 usuarios distintos.

Cómo correrlo:  node ejercicios/01-top-usuarios.ts   (o: npx tsx ejercicios/01-top-usuarios.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/01.ts";

export function topUsuarios(transacciones: [string, number][], k: number): string[] {
  // Escribí tu solución acá.
  return [];
}

correr("Ejercicio 01", topUsuarios, casos);
