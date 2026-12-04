// Asistente de voz: lo que devuelve el LLM se valida en codigo antes de usarlo (puede inventar o equivocarse).
import { describe, expect, it } from "vitest";
import { HERRAMIENTAS, leerParametros } from "../src/lib/asistente/herramientas";

describe("leerParametros: buscar_productos", () => {
  it("limpia el texto y pasa max_euros a maxEuros", () => {
    expect(leerParametros("buscar_productos", { texto: " Rosas ", categoria: "amor", max_euros: 40 }))
      .toEqual({ texto: "Rosas", categoria: "amor", maxEuros: 40 });
  });
  it("descarta una categoria que no existe", () => {
    expect(leerParametros("buscar_productos", { texto: "rosas", categoria: "bodas" })).toEqual({ texto: "rosas" });
  });
  it("descarta un precio negativo o que no es un numero, y conserva los decimales", () => {
    expect(leerParametros("buscar_productos", { max_euros: -5 })).toEqual({});
    expect(leerParametros("buscar_productos", { max_euros: "cuarenta" })).toEqual({});
    expect(leerParametros("buscar_productos", { max_euros: 40.5 })).toEqual({ maxEuros: 40.5 });
  });
  it("recorta un texto de mas de 100 caracteres", () => {
    const r = leerParametros("buscar_productos", { texto: "a".repeat(150) });
    expect(r).toEqual({ texto: "a".repeat(100) });
  });
});

describe("leerParametros: anadir_al_carrito", () => {
  it("cantidad 1 por defecto", () => {
    expect(leerParametros("anadir_al_carrito", { producto: "rosas" })).toEqual({ producto: "rosas", cantidad: 1 });
  });
  it("conserva una cantidad valida", () => {
    expect(leerParametros("anadir_al_carrito", { producto: "rosas", cantidad: 3 })).toEqual({ producto: "rosas", cantidad: 3 });
  });
  it("una cantidad rara se queda en 1", () => {
    for (const cantidad of [0, 25, 2.5]) {
      expect(leerParametros("anadir_al_carrito", { producto: "rosas", cantidad })).toEqual({ producto: "rosas", cantidad: 1 });
    }
  });
  it("sin producto, error", () => {
    expect(leerParametros("anadir_al_carrito", {})).toEqual({ error: "falta el producto" });
  });
});

describe("HERRAMIENTAS", () => {
  it("son exactamente las tres, con parametros de tipo object", () => {
    expect(HERRAMIENTAS.map((h) => h.nombre)).toEqual(["buscar_productos", "anadir_al_carrito", "ver_mis_pedidos"]);
    for (const h of HERRAMIENTAS) expect(h.parametros.type).toBe("object");
  });
});
