// Asistente de voz: lo que dice el asistente, en plantillas (sin un segundo LLM: no inventa nada al contestar).
// Los textos se leen en voz alta tal cual: espanol correcto, con tildes, y frases cortas.
import type { EstadoPedido } from "../../generated/prisma/enums";
import { ETIQUETA } from "../estados";
import { formatearPrecio } from "../formato";

export const FUERA_DE_ALCANCE = "Solo puedo ayudarte con los ramos de la tienda y con tus pedidos.";
export const NO_ENTENDIDO = "No te he entendido bien. ¿Qué ramo buscas?";
export const SIN_RESULTADOS = "No he encontrado nada así. Prueba con otra flor o con otro precio.";
export const VARIOS = "Tengo varios. ¿Cuál quieres?";
export const AGOTADO = "Ese está agotado ahora mismo.";
export const SIN_SESION = "Para ver tus pedidos, entra en tu cuenta.";
export const SIN_PEDIDOS = "Todavía no tienes pedidos.";

// "Tengo 5: Ramo de rosas rojas (39,90 €), Ramo de tulipanes (34,90 €) y 3 más."
export function textoBusqueda(total: number, primeros: { nombre: string; precio: number }[]): string {
  const nombrados = primeros.slice(0, 2).map((p) => `${p.nombre} (${formatearPrecio(p.precio)})`);
  const resto = total - nombrados.length;
  return `Tengo ${total}: ${nombrados.join(", ")}${resto > 0 ? ` y ${resto} más` : ""}.`;
}

export const textoNoEncontrado = (producto: string) => `No encuentro «${producto}» en la tienda.`;

export const textoAnadido = (cantidad: number, nombre: string) => `Añadido: ${cantidad} × ${nombre}.`;

export function textoPedidos(pedidos: { id: number; estado: EstadoPedido; total: number }[]): string {
  return pedidos.map((p) => `Pedido ${p.id}: ${ETIQUETA[p.estado]}, ${formatearPrecio(p.total)}.`).join(" ");
}
