# Critical thinking: 16 preguntas de práctica

Poné un reloj de **12 minutos** (es lo que dura la parte real) y respondé todas sin volver atrás. Las respuestas con explicación están en `critical-thinking-respuestas.md`; no lo abras hasta terminar.

Regla de oro: respondé solo con lo que dice el texto, no con lo que sabés del mundo.

---

**1.** Todos los ingenieros del equipo de pagos saben TypeScript. Algunas personas que saben TypeScript usan Vim.
Conclusión: "Algunos ingenieros del equipo de pagos usan Vim."
A) Verdadero  B) Falso  C) No se puede saber

**2.** Ningún servicio crítico se deploya los viernes. El servicio de cobros es un servicio crítico.
Conclusión: "El servicio de cobros no se deploya los viernes."
A) Verdadero  B) Falso  C) No se puede saber

**3.** Todas las gift cards de la tienda son productos digitales. Ningún producto digital tiene costo de envío.
Conclusión: "Algunos productos con costo de envío son gift cards de la tienda."
A) Verdadero  B) Falso  C) No se puede saber

*Texto para las preguntas 4 y 5:* En el último trimestre, los tickets de soporte bajaron un 30% después de lanzar la nueva página de ayuda. En el mismo período, la cantidad de usuarios activos se mantuvo estable.

**4.** Inferencia: "La nueva página de ayuda fue la única causa de la baja de tickets."
A) Verdadero  B) Probablemente verdadero  C) Datos insuficientes  D) Probablemente falso  E) Falso

**5.** Inferencia: "En el último trimestre hubo menos tickets por usuario activo que en el trimestre anterior."
A) Verdadero  B) Probablemente verdadero  C) Datos insuficientes  D) Probablemente falso  E) Falso

**6.** "Deberíamos pasar el equipo a trabajo asincrónico, porque así los ingenieros de distintas zonas horarias van a ser más productivos."
¿Qué supuesto hace este argumento?
A) Todos los ingenieros prefieren trabajar de forma asincrónica.
B) Hoy, trabajar en zonas horarias distintas le quita productividad al equipo.
C) Las reuniones sincrónicas son inútiles.
D) El equipo va a crecer en más zonas horarias.

**7.** "Nuestro CTO programa hace 20 años, así que si dice que los microservicios siempre son mejores que un monolito, tiene que ser cierto."
¿Qué falacia es?
A) Hombre de paja  B) Apelación a la autoridad  C) Falso dilema  D) Pendiente resbaladiza

**8.** "Si dejamos que un equipo elija su propio framework, después todos van a querer elegir, y en un año vamos a tener 30 stacks imposibles de mantener."
¿Qué falacia es?
A) Pendiente resbaladiza  B) Ad hominem  C) Apelación a la mayoría  D) Petición de principio

**9.** Pregunta: "¿La empresa debería exigir code review para todos los cambios?" ¿Cuál es el argumento más fuerte?
A) Sí, porque las empresas grandes lo hacen.
B) Sí, porque en los últimos 6 meses el 40% de los incidentes en producción vino de cambios sin revisar, que fueron solo el 10% de los deploys.
C) No, porque los ingenieros senior no se equivocan.
D) No, porque a algunos ingenieros no les gusta que les revisen el código.

**10.** Hay que hacer cinco deploys (A, B, C, D y E), uno detrás de otro.
- B va antes que D.
- A va inmediatamente después de C.
- E es el último.
- D no es ni el primero ni el cuarto.

¿Qué deploy va tercero?
A) A  B) B  C) C  D) D

**11.** ¿Qué número sigue? 2, 6, 12, 20, 30, ?
A) 40  B) 42  C) 44  D) 36

**12.** ¿Qué letra sigue? A, C, F, J, O, ?
A) T  B) U  C) V  D) S

**13.** Si el build pasa, se deploya a staging. Si se deploya a staging, QA lo prueba. QA no lo probó.
¿Qué se puede concluir con certeza?
A) El build pasó pero no se deployó.
B) El build no pasó.
C) QA no estaba disponible.
D) No se puede concluir nada.

**14.** "Si hay un bug en el checkout, los usuarios se quejan. Los usuarios se están quejando. Por lo tanto, hay un bug en el checkout."
¿El razonamiento es válido?
A) Sí, es válido.
B) No, porque las quejas pueden tener otra causa.
C) Sí, pero solo si las quejas son muchas.
D) No, porque los usuarios nunca se quejan de bugs.

**15.** "Los equipos que más usan IA tienen más bugs en producción. Por lo tanto, la IA genera bugs."
¿Qué debilita más esta conclusión?
A) La IA es una tecnología nueva.
B) Los equipos que más usan IA son también los que más código despachan, y cuando se mide por deploy tienen menos bugs.
C) Algunos ingenieros no confían en la IA.
D) Los bugs en producción son caros.

**16.** Pregunta: "¿La tienda debería aceptar pagos con una nueva criptomoneda?" ¿Cuál es el argumento más débil?
A) Sí, porque el 15% de los usuarios que abandonan el checkout lo hacen por no encontrar esa moneda.
B) No, porque integrarla cuesta tres meses del equipo de pagos y hoy hay prioridades con más impacto.
C) No, porque a mí esa moneda no me gusta.
D) Sí, porque los competidores directos ya la aceptan y reportan buen volumen.
