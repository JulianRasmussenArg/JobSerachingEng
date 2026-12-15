/*
Ejercicio 03 · Racha más larga bajo un límite                (ventana deslizante)

Tenés los montos de pedidos consecutivos (todos enteros positivos) y un límite de
gasto. Escribí ventanaMasLarga(montos, limite) que devuelva la longitud de la secuencia
contigua más larga cuya suma sea menor o igual a limite. Si ningún monto entra solo,
devolvé 0.

Ejemplo:
  montos = [2, 1, 5, 1, 1, 3, 2], limite = 7  ->  4   ([1, 1, 3, 2] suma 7)

Restricciones: hasta 200.000 montos, cada uno entre 1 y 1.000.

Cómo correrlo:  node ejercicios/03-ventana-mas-larga.ts   (o: npx tsx ejercicios/03-ventana-mas-larga.ts)
Tiempo sugerido: 30 a 35 minutos, sin IA ni buscadores.
*/
import { correr } from "../_test.ts";
import { casos } from "../casos/03.ts";

export function ventanaMasLarga(montos: number[], limite: number): number {
  // Escribí tu solución acá.
  return 0;
}

correr("Ejercicio 03", ventanaMasLarga, casos);
