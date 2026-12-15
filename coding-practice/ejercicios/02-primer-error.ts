/*
Ejercicio 02 · Primer error en una plantilla                       (pila / stack)

Las plantillas de mails usan (), [] y {}. Todo otro carácter se ignora.
Escribí primerError(s) que devuelva:

- -1 si todos los símbolos están bien balanceados y anidados;
- el índice del primer símbolo de cierre que no corresponde (porque no hay nada abierto
  o porque cierra un tipo distinto al último abierto);
- s.length si se llega al final con símbolos sin cerrar.

Ejemplos:
  "Hola {nombre}, tu pedido [#(123)] está listo"  ->  -1
  "{usuario(id]}"                                 ->  11   (el "]" cierra un "(")
  "total) = 5"                                    ->  5
  "{{monto}"                                      ->  8    (falta cerrar una llave)

Restricciones: s tiene hasta 300.000 caracteres.

Cómo correrlo:  node ejercicios/02-primer-error.ts   (o: npx tsx ejercicios/02-primer-error.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/02.ts";

export function primerError(s: string): number {
  // Escribí tu solución acá.
  return -1;
}

correr("Ejercicio 02", primerError, casos);
