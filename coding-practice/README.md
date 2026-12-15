# Práctica para una evaluación técnica online con tiempo

## Qué hay acá

- `ejercicios/`: 10 problemas de coding en TypeScript, estilo "intermediate-level algorithms". Cada archivo tiene el enunciado arriba, la función vacía para completar y corre sus casos de prueba al ejecutarlo.
- `soluciones/`: una solución comentada para cada ejercicio. Abrila solo después de intentar.
- `casos/`: los casos de prueba. Cada ejercicio incluye un caso grande que, igual que en las plataformas de evaluación, solo pasa si la solución es eficiente (límite de 1 segundo).
- `critical-thinking-preguntas.md` y `critical-thinking-respuestas.md`: 16 preguntas de lógica para hacer en 12 minutos.

## Cómo correrlo

Necesitás Node.js 22.18 o más nuevo (corre TypeScript directo). Verificalo con `node --version`.

```
cd practica
node ejercicios/01-top-usuarios.ts
```

Si tenés un Node más viejo, usá `npx tsx ejercicios/01-top-usuarios.ts` (lo descarga solo la primera vez).

La salida marca OK o FALLA por caso. En los casos chicos te muestra el esperado y lo que devolviste. En el caso grande solo dice si falló o si fue demasiado lento, como pasa con los casos ocultos de las plataformas de evaluación.

## Cómo practicar

1. Reloj de 30 a 35 minutos por ejercicio, sin IA, sin autocompletado de Copilot y sin buscar en Google (en la prueba real no vas a poder).
2. Primero leé el enunciado entero y pensá los casos borde. Después una solución que funcione; si sobra tiempo, optimizá.
3. Al terminar, compará con la solución: fijate el patrón (hash map, ventana, BFS, etc.), no solo el código.

Orden sugerido: 01, 02, 03, 09 (los más comunes); después 04, 05, 06; por último 07, 08, 10. Al final, uno al azar contra reloj y las preguntas de critical thinking.

| # | Tema | Patrón |
|---|---|---|
| 01 | Top usuarios por monto | Hash map + sort con desempate |
| 02 | Primer error en una plantilla | Pila |
| 03 | Racha más larga bajo un límite | Ventana deslizante |
| 04 | Minutos sin mantenimiento | Ordenar y fusionar intervalos |
| 05 | Camino más corto en un depósito | BFS en grilla |
| 06 | Mínimo de gift cards | Programación dinámica |
| 07 | Orden de deploy | Orden topológico |
| 08 | Capacidad mínima | Búsqueda binaria sobre la respuesta |
| 09 | Contar rachas con suma exacta | Sumas prefijas + hash map |
| 10 | Rate limiter | Cola / ventana de tiempo |

## Dónde encontrar más

- **LeetCode** (leetcode.com): filtrá por dificultad Medium; la lista "Top Interview 150" cubre estos mismos patrones.
- **NeetCode** (neetcode.io): la lista "NeetCode 150" agrupa los problemas por patrón y tiene video con la explicación de cada uno.
- **HackerRank** (hackerrank.com): el "Interview Preparation Kit" se parece al formato de estas evaluaciones (función a completar y casos ocultos).
- **Critical thinking**: buscá "Watson-Glaser practice test" o "syllogism practice test"; estas evaluaciones usan ese mismo tipo de preguntas.
