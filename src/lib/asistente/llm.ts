// Asistente de voz: del texto del cliente a una intencion (que herramienta y con que parametros).
// Adaptado del agente de voz del calendario: Gemini por defecto (capa gratuita, vale en Vercel) u Ollama en local
// (LLM=ollama). El LLM solo ELIGE: lo que devuelve se valida en herramientas.ts y se resuelve contra la BD en agente.ts.
// Las variables de entorno se leen en cada llamada (no al importar): asi los tests pueden cambiarlas.
import { TIENDA } from "../tienda";
import { HERRAMIENTAS, type NombreHerramienta } from "./herramientas";

export type Intencion = { herramienta: NombreHerramienta; args: unknown } | { herramienta: null; nota: string };

// Cuanto se espera a cada modelo. Hallazgo en el calendario: con Gemini saturado el principal daba 503 y el respaldo
// tardo 50 s en contestar; con 20 s para todos se cortaba siempre. Ollama carga el modelo en la primera frase.
// Con dos respaldos, 30 s cada uno: en el peor caso el cliente espera ~80 s y no ~140 s.
export const ESPERA = { principal: 20_000, respaldo: 30_000, local: 90_000 };

// Todos los modelos de Gemini saturados o mudos: el cliente ve el mismo mensaje que con un corte por tiempo
export class ErrorSaturado extends Error {
  constructor() {
    super("Gemini: todos los modelos saturados");
    this.name = "ErrorSaturado";
  }
}

const SISTEMA = `Eres el asistente de compra de la floristeria ${TIENDA.nombre} (ramos y centros de mesa).
Te llega lo que el cliente ha dicho, ya transcrito. Elige UNA de las herramientas y rellena sus parametros.
No inventes productos ni precios: para recomendar, busca en el catalogo.
Si lo que pide no es de la tienda ni de sus pedidos, no uses ninguna herramienta y responde solo: FUERA_DE_ALCANCE.`;

const proveedor = () => (process.env.LLM === "ollama" ? "ollama" : "gemini");

export async function interpretar(texto: string): Promise<Intencion> {
  return proveedor() === "ollama" ? conOllama(texto) : conGemini(texto);
}

// Solo se aceptan las herramientas que existen: un nombre inventado por el LLM no se ejecuta
function intencionDe(nombre: string | undefined, args: unknown, nota: string): Intencion {
  const h = HERRAMIENTAS.find((x) => x.nombre === nombre);
  return h ? { herramienta: h.nombre, args: args ?? {} } : { herramienta: null, nota: nombre ? "" : nota };
}

// Gemini: REST generateContent con function calling. La clave va en una cabecera, nunca en la URL (acabaria en logs).
// 503 ("high demand"): un reintento y, si sigue, los respaldos. El 429 no repite el mismo modelo: pasa al siguiente.
async function conGemini(texto: string): Promise<Intencion> {
  const clave = process.env.GEMINI_API_KEY;
  if (!clave) throw new Error("Falta GEMINI_API_KEY");
  const principal = process.env.GEMINI_MODELO || "gemini-3.8-flash";
  // Prueba real: con 3.8 y 3.5 saturados a la vez (503), solo contestaba 3.5-flash-lite. Se prueban en orden.
  const respaldos = (process.env.GEMINI_RESPALDO || "gemini-3.5-flash,gemini-3.5-flash-lite")
    .split(",").map((m) => m.trim()).filter(Boolean);
  const pedir = (modelo: string) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": clave },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SISTEMA }] },
        contents: [{ role: "user", parts: [{ text: texto }] }],
        tools: [{ functionDeclarations: HERRAMIENTAS.map((h) => ({ name: h.nombre, description: h.descripcion, parameters: h.parametros })) }],
        // los tokens de "pensar" cuentan dentro de maxOutputTokens: con poco margen la respuesta llega vacia
        generationConfig: { temperature: 0, maxOutputTokens: 2048 },
      }),
      signal: AbortSignal.timeout(modelo === principal ? ESPERA.principal : ESPERA.respaldo),
    });
  // Prueba real en Vercel: el principal se quedo mudo (sin 503, sin nada) y el respaldo contestaba en 4 s.
  // Un corte por tiempo pasa al siguiente modelo igual que un 503; cualquier otro error de red sube tal cual.
  const intentar = async (modelo: string) => {
    try {
      return await pedir(modelo);
    } catch (e) {
      if ((e as Error)?.name === "TimeoutError") return null;
      throw e;
    }
  };
  // 429 (limite por minuto) cuenta como "siguiente modelo": en Gemini el cupo es por modelo, asi que probar otro no
  // gasta el mismo cupo (prueba real en Vercel: el 429 cortaba todo con otro modelo libre). El mismo modelo no se repite.
  const saturado = (x: Response | null) => !x || x.status === 503 || x.status === 429;
  let r = await intentar(principal);
  if (r?.status === 503) { await new Promise((ok) => setTimeout(ok, 1500)); r = await intentar(principal); }
  for (const modelo of respaldos) {
    if (!saturado(r)) break;
    r = await intentar(modelo);
  }
  if (!r || r.status === 503) throw new ErrorSaturado();
  const datos = await r.json();
  if (!r.ok) throw new Error(r.status === 429 ? "Gemini: límite de la capa gratuita, espera un minuto" : `Gemini respondió ${r.status}`);
  const partes: { text?: string; functionCall?: { name: string; args?: unknown } }[] = datos.candidates?.[0]?.content?.parts ?? [];
  const llamada = partes.find((p) => p.functionCall)?.functionCall;
  return intencionDe(llamada?.name, llamada?.args, partes.map((p) => p.text ?? "").join("").trim());
}

async function conOllama(texto: string): Promise<Intencion> {
  const r = await fetch(`${process.env.OLLAMA_URL || "http://localhost:11434"}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model: process.env.OLLAMA_MODELO || "llama3.1",
      stream: false,
      options: { temperature: 0, num_predict: 200 },
      tools: HERRAMIENTAS.map((h) => ({ type: "function", function: { name: h.nombre, description: h.descripcion, parameters: h.parametros } })),
      messages: [{ role: "system", content: SISTEMA }, { role: "user", content: texto }],
    }),
    signal: AbortSignal.timeout(ESPERA.local),
  });
  if (!r.ok) throw new Error(`Ollama respondió ${r.status}`);
  const datos = await r.json();
  const llamada = datos.message?.tool_calls?.[0]?.function;
  return intencionDe(llamada?.name, llamada?.arguments, (datos.message?.content ?? "").trim());
}

// Lo que ve y oye el cliente cuando el LLM falla: en espanol y diciendo que hacer, nunca "TimeoutError".
export function errorLegible(e: unknown, p: "gemini" | "ollama" = proveedor()): string {
  const nombre = (e as Error)?.name;
  const m = (e as Error)?.message ?? String(e);
  if (nombre === "TimeoutError" || nombre === "AbortError" || nombre === "ErrorSaturado") {
    return p === "ollama"
      ? "El modelo local tarda demasiado. ¿Está Ollama abierto y el modelo descargado?"
      : "El asistente está saturado y no ha contestado a tiempo. Prueba otra vez en un momento.";
  }
  if (p === "ollama" && /ollama|fetch failed|ECONNREFUSED/i.test(m)) return "El modelo no responde. ¿Está Ollama abierto?";
  return `No he podido contestarte: ${m}`;
}
