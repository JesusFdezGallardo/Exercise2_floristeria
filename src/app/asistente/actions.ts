"use server";
// Asistente de voz: une el LLM (interpretar), la ejecucion (ejecutar) y las consultas reales a la BD.
// No escribe en la BD: el carrito vive en el navegador y lo actualiza el panel con lo que devuelve esta accion.
import { ejecutar, type Dependencias, type ResultadoAsistente } from "@/lib/asistente/agente";
import { errorLegible, interpretar } from "@/lib/asistente/llm";
import { filtrarPorNombre } from "@/lib/asistente/nombres";
import { buscarProductos } from "@/lib/catalogo";
import { prisma } from "@/lib/prisma";
import { usuarioActual } from "@/lib/sesion";

const MAX_TEXTO = 500;

const aProducto = (p: { id: number; nombre: string; slug: string; precio: number; imagen: string; stock: number }) =>
  ({ id: p.id, nombre: p.nombre, slug: p.slug, precio: p.precio, imagen: p.imagen, stock: p.stock });

export async function preguntarAsistente(texto: string): Promise<ResultadoAsistente | { error: string }> {
  const frase = typeof texto === "string" ? texto.trim() : "";
  if (!frase) return { error: "No te he oído. ¿Qué buscas?" };
  if (frase.length > MAX_TEXTO) return { error: "Dímelo en menos palabras." };
  try {
    const usuario = await usuarioActual();
    const deps: Dependencias = {
      // buscarProductos ya deja fuera los ocultos y busca sin tildes
      buscar: async (p) =>
        (await buscarProductos({ q: p.texto ?? "", categoria: p.categoria ?? "", min: null, max: p.maxEuros ?? null, orden: "precio-asc" })).map(aProducto),
      // palabra a palabra y en singular ("ramos de girasoles" -> "Ramo de girasoles"), sobre el catalogo visible
      buscarPorNombre: async (q) =>
        filtrarPorNombre(await buscarProductos({ q: "", categoria: "", min: null, max: null, orden: "precio-asc" }), q).map(aProducto),
      usuarioId: usuario?.id ?? null,
      pedidosDe: (usuarioId) =>
        prisma.pedido.findMany({
          where: { usuarioId },
          orderBy: { creadoEn: "desc" },
          take: 3,
          select: { id: true, estado: true, total: true, creadoEn: true },
        }),
    };
    return await ejecutar(await interpretar(frase), deps);
  } catch (e) {
    console.error("[asistente]", e);
    return { error: errorLegible(e) };
  }
}
