// Asistente de voz: encontrar el producto que nombra el cliente. Hallazgo de la prueba real: el LLM paso
// "ramos de girasoles" y la busqueda por la frase entera no encontraba "Ramo de girasoles".
import { describe, expect, it } from "vitest";
import { filtrarPorNombre, palabrasClave } from "../src/lib/asistente/nombres";

const catalogo = [
  { id: 1, nombre: "Ramo de 12 rosas rojas" },
  { id: 2, nombre: "Ramo de peonías rosas" },
  { id: 3, nombre: "Ramo de girasoles" },
  { id: 4, nombre: "Ramo de tulipanes variados" },
  { id: 5, nombre: "Centro de margaritas y lavanda" },
];
const ids = (texto: string) => filtrarPorNombre(catalogo, texto).map((p) => p.id);

describe("palabrasClave", () => {
  it("quita articulos y preposiciones, tildes y plurales", () => {
    expect(palabrasClave("los Ramos de Girasoles")).toEqual(["ramo", "girasol"]);
    expect(palabrasClave("unas peonías")).toEqual(["peonia"]);
    expect(palabrasClave("tulipanes")).toEqual(["tulipan"]);
  });
});

describe("filtrarPorNombre", () => {
  it("plural (prueba real): 'ramos de girasoles' encuentra 'Ramo de girasoles'", () => {
    expect(ids("ramos de girasoles")).toEqual([3]);
  });
  it("todas las palabras tienen que estar", () => {
    expect(ids("rosas rojas")).toEqual([1]);
    expect(ids("rosas")).toEqual([1, 2]); // dos candidatos: el asistente preguntara cual
  });
  it("sin tildes", () => {
    expect(ids("peonias")).toEqual([2]);
  });
  it("algo que no existe no encuentra nada", () => {
    expect(ids("orquideas azules")).toEqual([]);
  });
  it("solo palabras vacias: no encuentra nada (no 'todo el catalogo')", () => {
    expect(ids("el de")).toEqual([]);
  });
});
