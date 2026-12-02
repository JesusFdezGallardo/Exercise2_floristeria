// Asistente de voz: la llamada al LLM (Gemini) sin red. Se sustituye fetch y se comprueba la peticion y como se
// traduce la respuesta a una Intencion. Los errores llegan al cliente en espanol (hallazgo del agente del calendario:
// con Gemini saturado se veia "The operation was aborted due to timeout").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESPERA, errorLegible, interpretar } from "../src/lib/asistente/llm";

type Respuesta = { status: number; json?: unknown } | Error;
let llamadas: { url: string; init: RequestInit }[] = [];

function simularFetch(respuestas: Respuesta[]) {
  llamadas = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    llamadas.push({ url, init });
    const r = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status });
  });
}

const gemini = (parts: unknown[]) => ({ status: 200, json: { candidates: [{ content: { parts } }] } });
const corte = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

beforeEach(() => {
  vi.stubEnv("LLM", "gemini");
  vi.stubEnv("GEMINI_API_KEY", "clave-de-prueba");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("interpretar con Gemini", () => {
  it("una llamada a herramienta se convierte en la intencion", async () => {
    simularFetch([gemini([{ functionCall: { name: "buscar_productos", args: { texto: "rosas" } } }])]);
    expect(await interpretar("quiero rosas")).toEqual({ herramienta: "buscar_productos", args: { texto: "rosas" } });
  });

  it("la clave va en la cabecera, nunca en la URL, y lleva las tres herramientas", async () => {
    simularFetch([gemini([{ functionCall: { name: "ver_mis_pedidos", args: {} } }])]);
    await interpretar("como va mi pedido");
    const { url, init } = llamadas[0];
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("clave-de-prueba");
    expect(url).not.toContain("clave-de-prueba");
    const cuerpo = JSON.parse(init.body as string);
    expect(cuerpo.tools[0].functionDeclarations.map((f: { name: string }) => f.name))
      .toEqual(["buscar_productos", "anadir_al_carrito", "ver_mis_pedidos"]);
  });

  it("solo texto: fuera de alcance, con la nota", async () => {
    simularFetch([gemini([{ text: "FUERA_DE_ALCANCE" }])]);
    expect(await interpretar("que tiempo hace")).toEqual({ herramienta: null, nota: "FUERA_DE_ALCANCE" });
  });

  it("una herramienta que no existe no se ejecuta", async () => {
    simularFetch([gemini([{ functionCall: { name: "borrar_todo", args: {} } }])]);
    expect((await interpretar("borra todo")).herramienta).toBeNull();
  });

  it("503, reintento y corte de los dos respaldos: rechaza tras cuatro llamadas, cada respaldo un modelo distinto", async () => {
    simularFetch([{ status: 503 }, { status: 503 }, corte()]);
    await expect(interpretar("rosas")).rejects.toThrow();
    expect(llamadas).toHaveLength(4);
    const modelos = llamadas.map((l) => l.url.split("/models/")[1].split(":")[0]);
    expect(new Set(modelos.slice(1)).size).toBe(3); // principal (reintento), respaldo y segundo respaldo
  });

  it("principal y primer respaldo saturados (prueba real): contesta el segundo respaldo", async () => {
    simularFetch([{ status: 503 }, { status: 503 }, { status: 503 }, gemini([{ functionCall: { name: "ver_mis_pedidos", args: {} } }])]);
    expect((await interpretar("mi pedido")).herramienta).toBe("ver_mis_pedidos");
    expect(llamadas).toHaveLength(4);
    expect(llamadas[3].url).toContain("gemini-3.5-flash-lite");
  });

  it("todos saturados: el mensaje es el de saturado, no 'respondio 503'", async () => {
    simularFetch([{ status: 503 }]);
    const e = await interpretar("rosas").catch((x) => x);
    expect(errorLegible(e, "gemini")).toBe("El asistente está saturado y no ha contestado a tiempo. Prueba otra vez en un momento.");
  });

  it("si el principal no contesta a tiempo, usa el respaldo (prueba real: gemini-3.8-flash mudo, 3.5 en 4 s)", async () => {
    simularFetch([corte(), gemini([{ functionCall: { name: "buscar_productos", args: { texto: "rosas" } } }])]);
    expect(await interpretar("rosas")).toEqual({ herramienta: "buscar_productos", args: { texto: "rosas" } });
    expect(llamadas).toHaveLength(2);
    const modelo = (u: string) => u.split("/models/")[1].split(":")[0];
    expect(modelo(llamadas[1].url)).not.toBe(modelo(llamadas[0].url));
  });

  it("429 en un modelo (prueba real): no repite ese modelo, pasa al siguiente (el limite es por modelo)", async () => {
    simularFetch([{ status: 429 }, gemini([{ functionCall: { name: "ver_mis_pedidos", args: {} } }])]);
    expect((await interpretar("mi pedido")).herramienta).toBe("ver_mis_pedidos");
    expect(llamadas).toHaveLength(2);
    const modelo = (u: string) => u.split("/models/")[1].split(":")[0];
    expect(modelo(llamadas[1].url)).not.toBe(modelo(llamadas[0].url));
  });

  it("429 en todos: una llamada por modelo y pide esperar", async () => {
    simularFetch([{ status: 429, json: { error: { message: "quota" } } }]);
    const e = await interpretar("rosas").catch((x) => x);
    expect(llamadas).toHaveLength(3);
    expect(errorLegible(e, "gemini")).toContain("espera un minuto");
  });
});

describe("errorLegible", () => {
  it("un corte por tiempo, en espanol", () => {
    expect(errorLegible(corte(), "gemini"))
      .toBe("El asistente está saturado y no ha contestado a tiempo. Prueba otra vez en un momento.");
  });
  it("Ollama cerrado", () => {
    expect(errorLegible(new TypeError("fetch failed"), "ollama")).toBe("El modelo no responde. ¿Está Ollama abierto?");
  });
  it("el respaldo espera mas que el principal", () => {
    expect(ESPERA.respaldo).toBeGreaterThan(ESPERA.principal);
  });
});
