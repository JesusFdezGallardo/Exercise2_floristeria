# Asistente de voz para comprar · diseño

Fecha: 2026-12-02 · Estado: aprobado (2026-12-02)

## Objetivo

Práctica: probar un agente de voz dentro de la tienda, reutilizando lo que ya funciona en `agente-voz-calendar`.
Sin complejidad de más: lo mínimo que funcione bien.

El cliente pulsa «Hablar» (o escribe), dice por ejemplo «quiero un ramo de rosas para un aniversario, menos de 40
euros», el asistente busca en el catálogo, contesta en texto y en voz, y si el cliente lo pide añade el ramo al
carrito. Pagar sigue igual: botón del carrito → Stripe.

Criterios de éxito:
- Una frase de búsqueda devuelve productos reales del catálogo (nunca inventados) y se oye la respuesta.
- «Añade el de rosas al carrito» lo añade al carrito del cliente (el mismo que ve en `/carrito`).
- Con sesión, «¿cómo va mi pedido?» lee sus pedidos; sin sesión, pide entrar.
- Funciona en Vercel (Gemini) y en local (Gemini u Ollama), igual que el calendario.

## Fuera de alcance

Pagar desde el chat, cambiar o cancelar pedidos, el panel de admin, memoria de la conversación entre frases, servidor
MCP, recomendaciones con criterios que no estén en los datos (colores, flores concretas más allá del nombre y la
descripción).

## Enfoques

| Enfoque | Decisión |
|---|---|
| 1. Copiar el patrón del calendario: Whisper en el navegador + LLM con herramientas + Prisma directo | **Elegido**: ya probado, pocas piezas, funciona en Vercel |
| 2. Reconocimiento de voz del navegador (Web Speech API) | Descartado: en Chrome el audio va a Google, solo Chrome/Edge, no reutiliza lo hecho |
| 3. Arquitectura completa del calendario (MCP de la tienda, memoria en cookie firmada) | Descartado: demasiada maquinaria para tres acciones |

## Cómo funciona

1. **Voz → texto (navegador):** `public/whisper-worker.js` y la captura/16 kHz de `BotonHablar` copiados del
   calendario (Transformers.js, `whisper-base`, el audio no sale del equipo). Caja de texto como alternativa.
2. **Texto → acción (servidor):** Server Action `preguntarAsistente(texto)` en `src/app/asistente/actions.ts`
   (las escrituras van en Server Actions; aquí no escribe en BD, pero sigue la convención). `src/lib/asistente/llm.ts`
   llama a Gemini (`LLM=gemini`, por defecto) u Ollama (`LLM=ollama`) con tres herramientas:
   - `buscar_productos { texto?, categoria?, max_euros? }` → reutiliza `buscarProductos` (respeta `visible` y la
     búsqueda sin tildes). Devuelve como mucho 4.
   - `anadir_al_carrito { producto, cantidad? }` → el servidor resuelve el producto contra la BD (visible y con
     stock); si hay varios candidatos, pregunta cuál. Sin confirmación: se deshace con un clic y no cobra nada.
   - `ver_mis_pedidos {}` → `usuarioActual()`; solo sus pedidos, últimos 3, con estado. Sin sesión: «entra en tu cuenta».
3. **Validación en código (como en el calendario):** nada de lo que dice el LLM llega al usuario sin pasar por la BD.
   Producto que no existe, oculto o agotado → se dice; precios y nombres salen de la BD, no del LLM. Máximo 500
   caracteres por frase. Fuera de alcance → «Solo puedo ayudarte con los ramos y tus pedidos».
4. **Carrito:** es de Zustand en el navegador. La Server Action devuelve `{ respuesta, productos?, anadir? }` y el
   componente llama a `useCarrito.anadir(...)` con los datos que vienen de la BD.
5. **Respuesta:** texto en el chat + voz (`speechSynthesis`, es-ES). Plantillas en código (sin segundo LLM), en
   español con tildes. Los productos encontrados salen como tarjetas con enlace a su ficha.
6. **Errores:** `errorLegible()` como en el calendario (saturado, tiempo agotado, Ollama cerrado), esperas 20 s / 60 s.

## Interfaz

Botón flotante «Asistente» abajo a la derecha en todas las páginas de cliente (no en `/admin`). Al abrirlo:

```
┌ Asistente ──────────────── × ┐
│ Tú: un ramo para un          │
│     aniversario, menos de 40 │
│ 🌸 Tengo 2: Ramo de rosas    │
│   rojas (39,90 €) y ...      │
│  [tarjeta] [tarjeta]         │
├──────────────────────────────┤
│ (🎤 Hablar)  [escribe...] ➤ │
└──────────────────────────────┘
```

## Entorno y pruebas

- Variables nuevas: `LLM`, `GEMINI_API_KEY`, `GEMINI_MODELO` (opcional), `OLLAMA_URL`/`OLLAMA_MODELO` (solo local).
  En `.env.example` sin valores, en Vercel `LLM=gemini` + clave, en el CI una clave ficticia si el build la pide.
- Tests (Vitest, en `tests/`): validación de los parámetros del LLM, resolución del producto (uno, varios, ninguno,
  oculto, agotado), plantillas de respuesta y `errorLegible`, con el LLM simulado. Antes de dar por hecho:
  `npx tsc --noEmit && npm run lint && npm test`.
- La marca solo en `src/lib/tienda.ts` (lo exige `tests/marca.test.ts`): el prompt la importa de ahí.

## Lo que decide quien lo construye

Nombres de componentes, estilo del panel (con los colores de `globals.css`), texto exacto de las plantillas.
