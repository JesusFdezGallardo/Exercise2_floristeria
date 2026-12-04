# Asistente de voz para comprar · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un asistente flotante en la tienda que, por voz o texto, busca ramos, los añade al carrito y dice cómo van los pedidos del cliente.

**Architecture:** Whisper en el navegador (worker copiado de `agente-voz-calendar`) → Server Action `preguntarAsistente` → LLM con 3 herramientas (Gemini u Ollama) → `ejecutar()` resuelve contra Prisma y responde con plantillas → el panel pinta, habla y, si toca, llama a `useCarrito.anadir`.

**Tech Stack:** Next.js 15 (App Router), Prisma 7, Zustand, Vitest, Transformers.js (CDN), Gemini REST / Ollama REST, `speechSynthesis`.

**Spec:** `docs/superpowers/specs/2026-12-02-asistente-voz-design.md`

## Global Constraints

- Todo en español: textos visibles con tildes; comentarios y commits en español.
- La marca solo en `src/lib/tienda.ts` (`TIENDA.nombre`); `tests/marca.test.ts` falla si aparece en otro archivo de `src/`.
- Precios en céntimos; se formatean solo al pintar con `formatearPrecio` (`src/lib/formato.ts`).
- Nombres, precios y stock que ve el cliente salen de la BD, nunca del LLM.
- Solo productos `visible: true` (reutilizar `buscarProductos`/`whereDe`, que ya lo aplican).
- `LLM` = `gemini` (por defecto) u `ollama`. Esperas: principal 20 000 ms, respaldo 60 000 ms, Ollama 90 000 ms.
- Máximo 500 caracteres por frase; como mucho 4 productos y 3 pedidos en una respuesta.
- Añadir al carrito no pide confirmación. Nada de pagar, cambiar ni cancelar pedidos desde el asistente.
- Claves solo en servidor: nada de `NEXT_PUBLIC_` para `GEMINI_API_KEY`.
- Antes de dar una tarea por hecha: `npx tsc --noEmit && npm run lint && npm test`.

## Review Focus

1. El LLM inventa un producto o un precio («rosas azules, 10 €») → se busca en la BD; si no hay, se dice que no hay. (Task 3)
2. «Añade el ramo» con varios candidatos → pregunta cuál, sin añadir nada. (Task 3)
3. Producto agotado u oculto pedido por nombre → no se añade y se dice por qué. (Task 3)
4. «¿Cómo va mi pedido?» sin sesión → pide entrar; nunca enseña pedidos de otro. (Task 3)
5. Gemini saturado o lento → mensaje en español, el panel no se queda en «pensando». (Tasks 2 y 4)

---

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/lib/asistente/herramientas.ts` | Esquema de las 3 herramientas y validación de sus parámetros (puro) |
| `src/lib/asistente/respuestas.ts` | Plantillas de texto (puro) |
| `src/lib/asistente/llm.ts` | Llamada a Gemini/Ollama, `ESPERA`, `errorLegible` |
| `src/lib/asistente/agente.ts` | `ejecutar()`: de la intención al resultado, con dependencias inyectadas (testeable sin BD) |
| `src/app/asistente/actions.ts` | Server Action `preguntarAsistente`: une LLM, Prisma y sesión |
| `public/whisper-worker.js` | Copia literal del calendario |
| `src/components/asistente/voz.ts` | `a16kHz`, `hablar`, `transcribir` (cliente) |
| `src/components/asistente/panel-asistente.tsx` | Botón flotante + panel de chat (cliente) |

---

### Task 1: Herramientas y validación de parámetros

**Files:**
- Create: `src/lib/asistente/herramientas.ts`
- Test: `tests/asistente-herramientas.test.ts`

**Interfaces:**
- Produces:
  - `type NombreHerramienta = "buscar_productos" | "anadir_al_carrito" | "ver_mis_pedidos"`
  - `const HERRAMIENTAS: { nombre: NombreHerramienta; descripcion: string; parametros: JSONSchema }[]`
  - `const CATEGORIAS = ["amor", "celebraciones", "condolencias", "para-casa"] as const` (los slugs de `prisma/catalogo-datos.ts`)
  - `type Parametros = { buscar_productos: { texto?: string; categoria?: string; maxEuros?: number }; anadir_al_carrito: { producto: string; cantidad: number }; ver_mis_pedidos: Record<string, never> }`
  - `function leerParametros<N extends NombreHerramienta>(nombre: N, args: unknown): Parametros[N] | { error: string }`

- [ ] **Step 1: Write the failing test** con estos casos:
  - `leerParametros("buscar_productos", { texto: " Rosas ", categoria: "amor", max_euros: 40 })` → `{ texto: "Rosas", categoria: "amor", maxEuros: 40 }`
  - categoría desconocida (`"bodas"`) se descarta → sin `categoria`; `max_euros: -5` o `"cuarenta"` se descarta → sin `maxEuros`; `max_euros: 40.5` se conserva
  - `texto` de más de 100 caracteres se recorta a 100
  - `leerParametros("anadir_al_carrito", { producto: "rosas" })` → `{ producto: "rosas", cantidad: 1 }`; `cantidad: 3` se conserva; `cantidad: 0`, `25` o `2.5` → `1`
  - `leerParametros("anadir_al_carrito", {})` → `{ error: "falta el producto" }`
  - `HERRAMIENTAS.map(h => h.nombre)` es exactamente las tres, y cada `parametros` es `type: "object"`

- [ ] **Step 2:** `npx vitest run tests/asistente-herramientas.test.ts` → FAIL (módulo no existe)
- [ ] **Step 3: Implement** `herramientas.ts`. Los nombres de parámetros del LLM van en snake_case (`max_euros`) y se devuelven en camelCase. Descripciones en español, cortas, diciendo cuándo usar cada una.
- [ ] **Step 4:** el test → PASS
- [ ] **Step 5: Commit** `git commit -m "Asistente: esquema de herramientas y validación de parámetros"`

---

### Task 2: LLM (Gemini u Ollama) con errores legibles

**Files:**
- Create: `src/lib/asistente/llm.ts`
- Modify: `.env.example` (sección «Asistente de voz», sin valores: `LLM`, `GEMINI_API_KEY`, `GEMINI_MODELO`, `OLLAMA_URL`, `OLLAMA_MODELO`)
- Test: `tests/asistente-llm.test.ts`

**Interfaces:**
- Consumes: `HERRAMIENTAS`, `NombreHerramienta` (Task 1); `TIENDA` (`src/lib/tienda.ts`)
- Produces:
  - `type Intencion = { herramienta: NombreHerramienta; args: unknown } | { herramienta: null; nota: string }`
  - `async function interpretar(texto: string): Promise<Intencion>`
  - `const ESPERA = { principal: 20_000, respaldo: 60_000, local: 90_000 }`
  - `function errorLegible(e: unknown, proveedor?: "gemini" | "ollama"): string`

Copiar y adaptar `conGemini`/`conOllama` de `agente-voz-calendar/src/lib/intencion.ts` (503 → reintento a los 1,5 s → modelo de respaldo `gemini-3.5-flash`; 429 sin reintento; clave en cabecera `x-goog-api-key`, nunca en la URL; `maxOutputTokens: 2048`). Sistema: asistente de `TIENDA.nombre`, elige UNA herramienta; si no es de la tienda, responde solo `FUERA_DE_ALCANCE`. Una herramienta devuelta que no está en `HERRAMIENTAS` → `{ herramienta: null, nota: "" }`.

- [ ] **Step 1: Write the failing test** (fetch simulado con `vi.stubGlobal`, `LLM=gemini`, `GEMINI_API_KEY=clave-de-prueba`):
  - respuesta con `functionCall { name: "buscar_productos", args: { texto: "rosas" } }` → `{ herramienta: "buscar_productos", args: { texto: "rosas" } }`
  - la petición lleva la clave en `x-goog-api-key` y la URL no contiene `clave-de-prueba`; lleva las 3 `functionDeclarations`
  - solo texto `FUERA_DE_ALCANCE` → `{ herramienta: null, nota: "FUERA_DE_ALCANCE" }`
  - `functionCall` con nombre `borrar_todo` → `herramienta: null`
  - 503, 503, y el tercer fetch lanza `DOMException("...", "TimeoutError")` → rechaza; 3 llamadas y la tercera a otro modelo
  - `errorLegible(new DOMException("x", "TimeoutError"), "gemini")` → `"El asistente está saturado y no ha contestado a tiempo. Prueba otra vez en un momento."`
  - `errorLegible(new TypeError("fetch failed"), "ollama")` → `"El modelo no responde. ¿Está Ollama abierto?"`
  - 429 → mensaje que contiene `"espera un minuto"`
  - `ESPERA.respaldo > ESPERA.principal`
- [ ] **Step 2:** `npx vitest run tests/asistente-llm.test.ts` → FAIL
- [ ] **Step 3: Implement** `llm.ts` (sin `server-only`: Vitest lo importa directamente; solo lo usa la Server Action).
- [ ] **Step 4:** el test → PASS
- [ ] **Step 5: Commit** `git commit -m "Asistente: intención con Gemini u Ollama y errores en español"`

---

### Task 3: Ejecutar la intención (con plantillas)

**Files:**
- Create: `src/lib/asistente/respuestas.ts`, `src/lib/asistente/agente.ts`
- Test: `tests/asistente-agente.test.ts`

**Interfaces:**
- Consumes: `leerParametros`, `Parametros` (Task 1); `Intencion` (Task 2); `formatearPrecio`; `ETIQUETA` (`src/lib/estados.ts`)
- Produces:
  - `type ProductoAsistente = { id: number; nombre: string; slug: string; precio: number; imagen: string; stock: number }`
  - `type PedidoAsistente = { id: number; estado: EstadoPedido; total: number; creadoEn: Date }`
  - `type Dependencias = { buscar(p: Parametros["buscar_productos"]): Promise<ProductoAsistente[]>; buscarPorNombre(texto: string): Promise<ProductoAsistente[]>; usuarioId: number | null; pedidosDe(usuarioId: number): Promise<PedidoAsistente[]> }`
  - `type ResultadoAsistente = { respuesta: string; productos?: ProductoAsistente[]; anadir?: { producto: ProductoAsistente; cantidad: number } }`
  - `async function ejecutar(i: Intencion, d: Dependencias): Promise<ResultadoAsistente>`

Reglas de `ejecutar` (las plantillas en `respuestas.ts`, una función por caso):
- `herramienta: null` → «Solo puedo ayudarte con los ramos de la tienda y con tus pedidos.»
- `buscar_productos`: 0 resultados → «No he encontrado nada así. Prueba con otra flor o con otro precio.»; si no, los 4 primeros con stock > 0 primero, y la respuesta nombra hasta 2 con su precio («Tengo 3: Ramo de rosas rojas (39,90 €), Ramo de tulipanes (34,90 €) y 1 más.»).
- `anadir_al_carrito`: `buscarPorNombre(producto)`; 0 → «No encuentro “X” en la tienda.»; más de 1 → «¿Cuál quieres?» + `productos` (sin `anadir`); 1 con `stock <= 0` → «Ese está agotado ahora mismo.» (sin `anadir`); 1 con stock → `anadir` con `cantidad = min(cantidad, stock)` y «Añadido: 2 × Ramo de rosas rojas.»
- `ver_mis_pedidos`: sin `usuarioId` → «Para ver tus pedidos, entra en tu cuenta.» (no llama a `pedidosDe`); 0 → «Todavía no tienes pedidos.»; si no, hasta 3: «Pedido 12: Enviado, 54,80 €.» con `ETIQUETA` y `formatearPrecio`.
- `leerParametros` con `error` → «No te he entendido bien. ¿Qué ramo buscas?»

- [ ] **Step 1: Write the failing test** con dependencias falsas, un caso por regla de arriba (las cadenas exactas), más:
  - el LLM pide `anadir_al_carrito { producto: "rosas azules" }` y `buscarPorNombre` devuelve `[]` → sin `anadir` (Review Focus 1)
  - pedidos: `pedidosDe` es un `vi.fn()` que no se llama sin sesión (Review Focus 4)
  - cantidad 5 con stock 2 → `anadir.cantidad === 2`
- [ ] **Step 2:** `npx vitest run tests/asistente-agente.test.ts` → FAIL
- [ ] **Step 3: Implement** `respuestas.ts` y `agente.ts` (sin Prisma: todo llega por `Dependencias`).
- [ ] **Step 4:** el test → PASS
- [ ] **Step 5: Commit** `git commit -m "Asistente: ejecutar la intención contra el catálogo y los pedidos"`

---

### Task 4: Server Action y panel con voz

**Files:**
- Create: `src/app/asistente/actions.ts`, `public/whisper-worker.js` (copia literal de `agente-voz-calendar/public/whisper-worker.js`), `src/components/asistente/voz.ts`, `src/components/asistente/panel-asistente.tsx`
- Modify: `src/app/layout.tsx` (montar `<PanelAsistente />` tras `{children}`), `.github/workflows/ci.yml` (`LLM: gemini`, `GEMINI_API_KEY: ficticia_para_ci` en `env` solo si el build lo pide), `CLAUDE.md` y `docs/NOTAS-DEL-PROYECTO.md` (una entrada «Asistente de voz»), `README.md` (fila en la tabla de requisitos)

**Interfaces:**
- Consumes: `interpretar`, `errorLegible` (Task 2); `ejecutar`, `ResultadoAsistente`, `Dependencias` (Task 3); `buscarProductos` (`src/lib/catalogo.ts`, con `{ q, categoria, min: null, max, orden: "precio-asc" }`); `usuarioActual` (`src/lib/sesion.ts`); `useCarrito` (`src/store/carrito.ts`)
- Produces:
  - `"use server"` `async function preguntarAsistente(texto: string): Promise<ResultadoAsistente | { error: string }>`
  - `voz.ts`: `a16kHz(audio: Blob): Promise<Float32Array>`, `hablar(texto: string): void`, `transcribir(audio: Float32Array): Promise<string>` (copiados de `BotonHablar.tsx` del calendario; el worker como singleton de módulo)

`preguntarAsistente`: recorta y rechaza vacío o > 500 caracteres («Dímelo en menos palabras.»); `buscarPorNombre` = `buscarProductos` con `q` = texto; `pedidosDe` = `prisma.pedido.findMany({ where: { usuarioId }, orderBy: { creadoEn: "desc" }, take: 3 })`; cualquier excepción → `{ error: errorLegible(e) }`.

Panel: botón flotante «Asistente» abajo a la derecha; oculto si `usePathname()` empieza por `/admin`. Abierto: lista de mensajes (tú / asistente), tarjetas de `productos` con enlace a `/producto/<id>`, botón «Hablar» (grabar → `a16kHz` → `transcribir` → `preguntarAsistente`), caja de texto con «Enviar». Si hay `anadir` → `useCarrito.getState().anadir(...)` + `toast.success`. Cada respuesta (o `error`) se pinta y se pasa a `hablar()`. Mientras espera, «Pensando…» y botones desactivados; siempre se vuelve a reposo en `finally` (Review Focus 5). Colores del tema de `globals.css`.

- [ ] **Step 1:** `npx tsc --noEmit && npm run lint && npm test` → PASS con todo lo anterior
- [ ] **Step 2: Implement** los archivos de esta tarea.
- [ ] **Step 3:** `npx tsc --noEmit && npm run lint && npm test` → PASS (incluido `tests/marca.test.ts`)
- [ ] **Step 4: Verificar en el navegador** con `npm run dev` y `LLM` en `.env`:
  - escrito «un ramo para un aniversario, menos de 40 euros» → tarjetas de productos reales y voz
  - «añade el ramo de rosas rojas» → aparece en `/carrito`
  - «¿cómo va mi pedido?» sin sesión → pide entrar; con sesión → sus pedidos
  - «¿qué tiempo hace?» → fuera de alcance
  - botón Hablar: la misma búsqueda por voz (la primera vez descarga Whisper)
  - en `/admin` no aparece el botón
- [ ] **Step 5: Commit** `git commit -m "Asistente: panel con voz en la tienda"`
