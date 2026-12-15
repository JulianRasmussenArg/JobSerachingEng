import { correr } from "../_test.ts";
import { casos } from "../casos/02.ts";

// Solución 02. Pila con los índices de los símbolos abiertos. O(n).
export function primerError(s: string): number {
  const pares: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const pila: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[" || c === "{") pila.push(c);
    else if (c in pares) {
      if (pila.length === 0 || pila[pila.length - 1] !== pares[c]) return i;
      pila.pop();
    }
  }
  return pila.length === 0 ? -1 : s.length;
}

correr("Solución 02", primerError, casos);
