// Asistente de voz: de la intencion del LLM al resultado, sin base de datos (las consultas llegan como dependencias).
// Lo importante: nombres, precios y stock salen de la "BD", nunca del LLM; nada se anade si hay duda.
import { describe, expect, it, vi } from "vitest";
import { ejecutar, type Dependencias, type PedidoAsistente, type ProductoAsistente } from "../src/lib/asistente/agente";
import { formatearPrecio } from "../src/lib/formato";

const producto = (id: number, nombre: string, precio: number, stock = 5): ProductoAsistente =>
  ({ id, nombre, slug: `p${id}`, precio, imagen: `/productos/p${id}.svg`, stock });

const rosas = producto(1, "Ramo de rosas rojas", 3990);
const tulipanes = producto(2, "Ramo de tulipanes", 3490);
const girasoles = producto(3, "Ramo de girasoles", 2990);

function deps(d: Partial<Dependencias> = {}): Dependencias {
  return {
    buscar: async () => [],
    buscarPorNombre: async () => [],
    usuarioId: null,
    pedidosDe: async () => [],
    ...d,
  };
}

describe("fuera de alcance y parametros malos", () => {
  it("sin herramienta: solo la tienda y los pedidos", async () => {
    const r = await ejecutar({ herramienta: null, nota: "FUERA_DE_ALCANCE" }, deps());
    expect(r).toEqual({ respuesta: "Solo puedo ayudarte con los ramos de la tienda y con tus pedidos." });
  });
  it("parametros que no valen: repregunta", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: {} }, deps());
    expect(r).toEqual({ respuesta: "No te he entendido bien. ¿Qué ramo buscas?" });
  });
});

describe("buscar_productos", () => {
  it("sin resultados", async () => {
    const r = await ejecutar({ herramienta: "buscar_productos", args: { texto: "orquideas" } }, deps());
    expect(r).toEqual({ respuesta: "No he encontrado nada así. Prueba con otra flor o con otro precio." });
  });
  it("nombra hasta dos con su precio y devuelve como mucho cuatro, los que tienen stock primero", async () => {
    const agotado = producto(4, "Centro de lirios", 4500, 0);
    const extra = producto(5, "Ramo de gerberas", 2500);
    const buscar = vi.fn(async () => [agotado, rosas, tulipanes, girasoles, extra]);
    const r = await ejecutar({ herramienta: "buscar_productos", args: { texto: "ramo", max_euros: 40 } }, deps({ buscar }));
    expect(buscar).toHaveBeenCalledWith({ texto: "ramo", maxEuros: 40 });
    expect(r.productos?.map((p) => p.id)).toEqual([1, 2, 3, 5]);
    expect(r.respuesta).toBe(
      `Tengo 5: Ramo de rosas rojas (${formatearPrecio(3990)}), Ramo de tulipanes (${formatearPrecio(3490)}) y 3 más.`
    );
  });
  it("con un solo resultado no dice 'y 0 más'", async () => {
    const r = await ejecutar({ herramienta: "buscar_productos", args: {} }, deps({ buscar: async () => [rosas] }));
    expect(r.respuesta).toBe(`Tengo 1: Ramo de rosas rojas (${formatearPrecio(3990)}).`);
  });
});

describe("anadir_al_carrito", () => {
  it("producto que no existe (el LLM lo ha inventado): no se anade", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: { producto: "rosas azules" } }, deps());
    expect(r).toEqual({ respuesta: "No encuentro «rosas azules» en la tienda." });
  });
  it("varios candidatos: pregunta cual, sin anadir", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: { producto: "ramo" } },
      deps({ buscarPorNombre: async () => [rosas, tulipanes] }));
    expect(r.anadir).toBeUndefined();
    expect(r.respuesta).toBe("Tengo varios. ¿Cuál quieres?");
    expect(r.productos).toEqual([rosas, tulipanes]);
  });
  it("agotado: no se anade", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: { producto: "lirios" } },
      deps({ buscarPorNombre: async () => [producto(4, "Centro de lirios", 4500, 0)] }));
    expect(r).toEqual({ respuesta: "Ese está agotado ahora mismo." });
  });
  it("uno con stock: se anade con los datos de la BD", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: { producto: "rosas", cantidad: 2 } },
      deps({ buscarPorNombre: async () => [rosas] }));
    expect(r).toEqual({ respuesta: "Añadido: 2 × Ramo de rosas rojas.", anadir: { producto: rosas, cantidad: 2 } });
  });
  it("nunca mas que el stock", async () => {
    const r = await ejecutar({ herramienta: "anadir_al_carrito", args: { producto: "rosas", cantidad: 5 } },
      deps({ buscarPorNombre: async () => [{ ...rosas, stock: 2 }] }));
    expect(r.anadir?.cantidad).toBe(2);
  });
});

describe("ver_mis_pedidos", () => {
  const pedido = (id: number, estado: PedidoAsistente["estado"], total: number): PedidoAsistente =>
    ({ id, estado, total, creadoEn: new Date("2026-11-30") });

  it("sin sesion pide entrar y no consulta pedidos de nadie", async () => {
    const pedidosDe = vi.fn(async () => [pedido(1, "PAGADO", 1000)]);
    const r = await ejecutar({ herramienta: "ver_mis_pedidos", args: {} }, deps({ pedidosDe }));
    expect(r).toEqual({ respuesta: "Para ver tus pedidos, entra en tu cuenta." });
    expect(pedidosDe).not.toHaveBeenCalled();
  });
  it("sin pedidos", async () => {
    const r = await ejecutar({ herramienta: "ver_mis_pedidos", args: {} }, deps({ usuarioId: 7 }));
    expect(r).toEqual({ respuesta: "Todavía no tienes pedidos." });
  });
  it("hasta tres, con su estado y total", async () => {
    const pedidosDe = vi.fn(async () => [pedido(12, "ENVIADO", 5480), pedido(9, "ENTREGADO", 3990), pedido(5, "CANCELADO", 100), pedido(2, "PAGADO", 100)]);
    const r = await ejecutar({ herramienta: "ver_mis_pedidos", args: {} }, deps({ usuarioId: 7, pedidosDe }));
    expect(pedidosDe).toHaveBeenCalledWith(7);
    expect(r.respuesta).toBe(
      `Pedido 12: Enviado, ${formatearPrecio(5480)}. Pedido 9: Entregado, ${formatearPrecio(3990)}. Pedido 5: Cancelado, ${formatearPrecio(100)}.`
    );
  });
});
