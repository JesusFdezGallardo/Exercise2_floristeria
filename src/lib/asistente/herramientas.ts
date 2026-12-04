// Asistente de voz: las tres herramientas que puede elegir el LLM y la validacion de lo que devuelve.
// El LLM puede inventar o equivocarse (una categoria que no existe, "cuarenta" como precio, 25 ramos): todo se
// comprueba aqui, en codigo, antes de tocar la base de datos o el carrito.

export type NombreHerramienta = "buscar_productos" | "anadir_al_carrito" | "ver_mis_pedidos";

// Los slugs de prisma/catalogo-datos.ts
export const CATEGORIAS = ["amor", "celebraciones", "condolencias", "para-casa"] as const;

type EsquemaJson = { type: "object"; properties: Record<string, unknown>; required?: string[] };

export const HERRAMIENTAS: { nombre: NombreHerramienta; descripcion: string; parametros: EsquemaJson }[] = [
  {
    nombre: "buscar_productos",
    descripcion:
      "Busca ramos y centros en el catalogo. Usala cuando el cliente pida ideas, busque una flor, una ocasion o un precio.",
    parametros: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Flor o palabra del nombre del producto, por ejemplo: rosas, girasoles" },
        categoria: { type: "string", enum: [...CATEGORIAS], description: "Ocasion: amor, celebraciones, condolencias o para-casa" },
        max_euros: { type: "number", description: "Precio maximo en euros" },
      },
    },
  },
  {
    nombre: "anadir_al_carrito",
    descripcion: "Anade un producto al carrito. Usala solo si el cliente pide expresamente anadirlo o comprarlo.",
    parametros: {
      type: "object",
      properties: {
        producto: { type: "string", description: "Nombre del producto tal como lo dice el cliente" },
        cantidad: { type: "integer", description: "Cuantos (1 si no lo dice)" },
      },
      required: ["producto"],
    },
  },
  {
    nombre: "ver_mis_pedidos",
    descripcion: "Muestra los ultimos pedidos del cliente y su estado. Usala si pregunta por su pedido o su compra.",
    parametros: { type: "object", properties: {} },
  },
];

export type Parametros = {
  buscar_productos: { texto?: string; categoria?: string; maxEuros?: number };
  anadir_al_carrito: { producto: string; cantidad: number };
  ver_mis_pedidos: Record<string, never>;
};

const MAX_TEXTO = 100;
const MAX_CANTIDAD = 10;

const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_TEXTO) : undefined);

export function leerParametros<N extends NombreHerramienta>(nombre: N, args: unknown): Parametros[N] | { error: string } {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;

  if (nombre === "buscar_productos") {
    const r: Parametros["buscar_productos"] = {};
    const t = texto(a.texto);
    if (t) r.texto = t;
    if (typeof a.categoria === "string" && (CATEGORIAS as readonly string[]).includes(a.categoria)) r.categoria = a.categoria;
    if (typeof a.max_euros === "number" && Number.isFinite(a.max_euros) && a.max_euros > 0) r.maxEuros = a.max_euros;
    return r as Parametros[N];
  }

  if (nombre === "anadir_al_carrito") {
    const producto = texto(a.producto);
    if (!producto) return { error: "falta el producto" };
    const c = a.cantidad;
    const cantidad = typeof c === "number" && Number.isInteger(c) && c >= 1 && c <= MAX_CANTIDAD ? c : 1;
    return { producto, cantidad } as Parametros[N];
  }

  return {} as Parametros[N];
}
