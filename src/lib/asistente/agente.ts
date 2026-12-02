// Asistente de voz: de la intencion del LLM al resultado que ve y oye el cliente.
// No usa Prisma directamente: las consultas llegan como dependencias (la Server Action pone las reales y los tests,
// unas falsas). Regla de oro: nombres, precios y stock salen de la BD; si hay duda, se pregunta y no se anade nada.
import type { EstadoPedido } from "../../generated/prisma/enums";
import { leerParametros, type Parametros } from "./herramientas";
import type { Intencion } from "./llm";
import * as R from "./respuestas";

export type ProductoAsistente = { id: number; nombre: string; slug: string; precio: number; imagen: string; stock: number };
export type PedidoAsistente = { id: number; estado: EstadoPedido; total: number; creadoEn: Date };

export type Dependencias = {
  buscar(p: Parametros["buscar_productos"]): Promise<ProductoAsistente[]>;
  buscarPorNombre(texto: string): Promise<ProductoAsistente[]>;
  usuarioId: number | null;
  pedidosDe(usuarioId: number): Promise<PedidoAsistente[]>;
};

export type ResultadoAsistente = {
  respuesta: string;
  productos?: ProductoAsistente[];
  anadir?: { producto: ProductoAsistente; cantidad: number };
};

const MAX_PRODUCTOS = 4;
const MAX_PEDIDOS = 3;

export async function ejecutar(i: Intencion, d: Dependencias): Promise<ResultadoAsistente> {
  if (i.herramienta === null) return { respuesta: R.FUERA_DE_ALCANCE };

  if (i.herramienta === "buscar_productos") {
    const p = leerParametros("buscar_productos", i.args);
    if ("error" in p) return { respuesta: R.NO_ENTENDIDO };
    const encontrados = await d.buscar(p);
    if (encontrados.length === 0) return { respuesta: R.SIN_RESULTADOS };
    // los que se pueden comprar, primero (sort es estable: dentro de cada grupo se respeta el orden de la BD)
    const productos = [...encontrados].sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0)).slice(0, MAX_PRODUCTOS);
    return { respuesta: R.textoBusqueda(encontrados.length, productos), productos };
  }

  if (i.herramienta === "anadir_al_carrito") {
    const p = leerParametros("anadir_al_carrito", i.args);
    if ("error" in p) return { respuesta: R.NO_ENTENDIDO };
    const candidatos = await d.buscarPorNombre(p.producto);
    if (candidatos.length === 0) return { respuesta: R.textoNoEncontrado(p.producto) };
    if (candidatos.length > 1) return { respuesta: R.VARIOS, productos: candidatos.slice(0, MAX_PRODUCTOS) };
    const [producto] = candidatos;
    if (producto.stock <= 0) return { respuesta: R.AGOTADO };
    const cantidad = Math.min(p.cantidad, producto.stock);
    return { respuesta: R.textoAnadido(cantidad, producto.nombre), anadir: { producto, cantidad } };
  }

  // ver_mis_pedidos: solo los del cliente que ha entrado; sin sesion ni se consulta
  if (d.usuarioId === null) return { respuesta: R.SIN_SESION };
  const pedidos = (await d.pedidosDe(d.usuarioId)).slice(0, MAX_PEDIDOS);
  return { respuesta: pedidos.length === 0 ? R.SIN_PEDIDOS : R.textoPedidos(pedidos) };
}
