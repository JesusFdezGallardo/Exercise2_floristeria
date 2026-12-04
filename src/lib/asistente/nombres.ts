// Asistente de voz: que producto nombra el cliente. Hallazgo de la prueba real: el LLM paso "ramos de girasoles" y
// buscar la frase entera (LIKE '%ramos de girasoles%') no encontraba "Ramo de girasoles". Ahora se busca palabra a
// palabra: sin articulos ni preposiciones, sin tildes y en singular; el producto tiene que contenerlas todas.
// Funcion pura: el catalogo es pequeno (una floristeria de barrio), se filtra en memoria.
import { normalizar } from "../busqueda";

const VACIAS = new Set(["el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "a", "y", "con", "para", "en"]);

// Singular sencillo del espanol: "girasoles" -> "girasol", "tulipanes" -> "tulipan", "rosas" -> "rosa"
function singular(palabra: string): string {
  if (/[lnrdz]es$/.test(palabra) && palabra.length > 4) return palabra.slice(0, -2);
  if (palabra.endsWith("s") && palabra.length > 3) return palabra.slice(0, -1);
  return palabra;
}

export function palabrasClave(texto: string): string[] {
  return normalizar(texto)
    .split(/[^a-z0-9ñ]+/)
    .filter((p) => p && !VACIAS.has(p))
    .map(singular);
}

export function filtrarPorNombre<T extends { nombre: string }>(productos: T[], texto: string): T[] {
  const claves = palabrasClave(texto);
  if (claves.length === 0) return [];
  return productos.filter((p) => {
    const nombre = normalizar(p.nombre);
    return claves.every((c) => nombre.includes(c));
  });
}
