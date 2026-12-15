import { type Caso, rng } from "../_test.ts";

function grande(): string {
  const r = rng(202);
  const pila: string[] = [];
  const abre = "([{";
  const cierra: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  let s = "";
  for (let i = 0; i < 300_000; i++) {
    const x = r();
    if (x < 0.4) { const c = abre[Math.floor(r() * 3)]; pila.push(c); s += c; }
    else if (x < 0.8 && pila.length > 0) s += cierra[pila.pop()!];
    else s += "abc{x}"[Math.floor(r() * 3)];
  }
  while (pila.length > 0) s += cierra[pila.pop()!];
  // Un error cerca del final.
  return s.slice(0, s.length - 7) + "]" + s.slice(s.length - 7);
}

export const casos: Caso[] = [
  { nombre: "plantilla válida", args: ["Hola {nombre}, tu pedido [#(123)] está listo"], esperado: -1 },
  { nombre: "cierre que no corresponde", args: ["{usuario(id]}"], esperado: 11 },
  { nombre: "cierre sin apertura", args: ["total) = 5"], esperado: 5 },
  { nombre: "quedan aperturas sin cerrar", args: ["{{monto}"], esperado: 8 },
  { nombre: "cadena vacía", args: [""], esperado: -1 },
  { nombre: "sin símbolos", args: ["texto plano"], esperado: -1 },
  { nombre: "anidado profundo", args: ["([{}])[]{()}"], esperado: -1 },
  { nombre: "caso grande: 300.000 caracteres", args: [grande()], esperado: 300153, oculto: true },
];
