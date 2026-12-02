"use client";
// Asistente de voz para comprar: boton flotante + panel de chat. El cliente habla (Whisper en el navegador) o escribe;
// la Server Action preguntarAsistente decide y responde; el panel pinta, lee en voz alta y, si toca, anade al carrito.
// No sale en /admin (es para clientes).
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle, Mic, Send, Square, X } from "lucide-react";
import { toast } from "sonner";
import { preguntarAsistente } from "@/app/asistente/actions";
import { Button } from "@/components/ui/button";
import type { ProductoAsistente } from "@/lib/asistente/agente";
import { formatearPrecio } from "@/lib/formato";
import { useCarrito } from "@/store/carrito";
import { a16kHz, hablar, prepararWhisper, transcribir } from "./voz";

type Mensaje = { de: "cliente" | "asistente"; texto: string; productos?: ProductoAsistente[]; error?: boolean };
type Estado = "listo" | "grabando" | "pensando";

const MAX_MS = 15_000; // una frase; si se alarga, se corta sola

export function PanelAsistente() {
  const ruta = usePathname();
  const [abierto, setAbierto] = useState(false);
  const [estado, setEstado] = useState<Estado>("listo");
  const [mensajes, setMensajes] = useState<Mensaje[]>([
    { de: "asistente", texto: "Hola. Dime qué buscas, por ejemplo: «un ramo para un aniversario, menos de 40 euros»." },
  ]);
  const [escrito, setEscrito] = useState("");
  const [voz, setVoz] = useState("");
  const grabadora = useRef<MediaRecorder | null>(null);
  const corte = useRef<ReturnType<typeof setTimeout> | null>(null);
  const final = useRef<HTMLDivElement>(null);

  // Con llaves: en Chrome scrollIntoView devuelve una Promise, y si el efecto la devuelve React la toma por la funcion
  // de limpieza ("destroy is not a function") y tumba la pagina entera.
  useEffect(() => {
    final.current?.scrollIntoView({ block: "end" });
  }, [mensajes, estado]);

  if (ruta.startsWith("/admin")) return null;

  function abrir() {
    setAbierto(true);
    prepararWhisper(setVoz); // la primera vez descarga el modelo de voz; las siguientes, de la cache
  }

  const anadirMensaje = (m: Mensaje) => setMensajes((ms) => [...ms, m]);

  async function preguntar(frase: string) {
    if (!frase.trim()) return;
    anadirMensaje({ de: "cliente", texto: frase.trim() });
    setEstado("pensando");
    try {
      const r = await preguntarAsistente(frase);
      if ("error" in r) {
        anadirMensaje({ de: "asistente", texto: r.error, error: true });
        hablar(r.error);
        return;
      }
      if (r.anadir) {
        const { producto, cantidad } = r.anadir;
        useCarrito.getState().anadir(
          { id: producto.id, nombre: producto.nombre, precio: producto.precio, imagen: producto.imagen, stock: producto.stock },
          cantidad
        );
        toast.success(`${cantidad} × ${producto.nombre} en el carrito`);
      }
      anadirMensaje({ de: "asistente", texto: r.respuesta, productos: r.productos });
      hablar(r.respuesta);
    } catch {
      const texto = "No he podido contestarte. Prueba otra vez en un momento.";
      anadirMensaje({ de: "asistente", texto, error: true });
    } finally {
      setEstado("listo"); // pase lo que pase, el panel no se queda en "pensando"
    }
  }

  async function empezarAGrabar() {
    if (!window.isSecureContext) return anadirMensaje({ de: "asistente", texto: "El micrófono solo funciona con HTTPS.", error: true });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const nombre = (e as DOMException).name;
      return anadirMensaje({
        de: "asistente",
        error: true,
        texto: nombre === "NotAllowedError"
          ? "Has denegado el micrófono. Actívalo en el candado de la barra de direcciones o escríbeme."
          : "No encuentro ningún micrófono. Puedes escribirme.",
      });
    }
    const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
    const trozos: Blob[] = [];
    rec.ondataavailable = (ev) => ev.data.size && trozos.push(ev.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); // apaga el piloto del microfono
      setEstado("pensando");
      try {
        const texto = await transcribir(await a16kHz(new Blob(trozos, { type: rec.mimeType || "audio/webm" })));
        if (!texto) {
          anadirMensaje({ de: "asistente", texto: "No te he oído. Habla un poco más cerca del micrófono.", error: true });
          setEstado("listo");
          return;
        }
        await preguntar(texto);
      } catch (e) {
        anadirMensaje({ de: "asistente", texto: (e as Error).message, error: true });
        setEstado("listo");
      }
    };
    rec.start();
    grabadora.current = rec;
    corte.current = setTimeout(pararDeGrabar, MAX_MS);
    setEstado("grabando");
  }

  function pararDeGrabar() {
    if (corte.current) clearTimeout(corte.current);
    if (grabadora.current?.state === "recording") grabadora.current.stop();
  }

  function enviarEscrito(ev: React.FormEvent) {
    ev.preventDefault();
    const frase = escrito;
    setEscrito("");
    preguntar(frase);
  }

  if (!abierto) {
    return (
      <Button onClick={abrir} size="lg" className="fixed right-4 bottom-4 z-50 rounded-full shadow-lg">
        <MessageCircle /> Asistente
      </Button>
    );
  }

  const ocupado = estado !== "listo";
  return (
    <section aria-label="Asistente"
      className="bg-card text-card-foreground fixed right-4 bottom-4 z-50 flex max-h-[80vh] w-[min(24rem,calc(100vw-2rem))] flex-col rounded-xl border shadow-xl">
      <header className="flex items-center justify-between border-b px-4 py-2">
        <h2 className="text-base font-semibold">Asistente</h2>
        <Button variant="ghost" size="icon" aria-label="Cerrar el asistente" onClick={() => setAbierto(false)}>
          <X />
        </Button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
        {mensajes.map((m, i) => (
          <div key={i} className={m.de === "cliente" ? "ml-8 text-right" : "mr-4"}>
            <p className={`inline-block rounded-lg px-3 py-2 ${m.de === "cliente" ? "bg-primary text-primary-foreground"
              : m.error ? "bg-destructive/10 text-destructive" : "bg-muted"}`}>
              {m.texto}
            </p>
            {m.productos && (
              <ul className="mt-2 grid grid-cols-2 gap-2">
                {m.productos.map((p) => (
                  <li key={p.id}>
                    <Link href={`/producto/${p.id}`} className="block rounded-lg border p-2 hover:bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element -- ilustraciones SVG locales */}
                      <img src={p.imagen} alt="" className="mb-1 aspect-square w-full rounded object-cover" />
                      <span className="block leading-tight">{p.nombre}</span>
                      <span className="text-muted-foreground">{p.stock > 0 ? formatearPrecio(p.precio) : "Agotado"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {estado === "pensando" && <p className="text-muted-foreground">Pensando…</p>}
        <div ref={final} />
      </div>

      <footer className="border-t p-3">
        {voz && <p className="text-muted-foreground mb-2 text-xs">{voz}</p>}
        <form onSubmit={enviarEscrito} className="flex items-center gap-2">
          {estado === "grabando" ? (
            <Button type="button" variant="destructive" size="icon" aria-label="Parar de grabar" onClick={pararDeGrabar}>
              <Square />
            </Button>
          ) : (
            <Button type="button" variant="outline" size="icon" aria-label="Hablar" disabled={ocupado} onClick={empezarAGrabar}>
              <Mic />
            </Button>
          )}
          <input value={escrito} onChange={(e) => setEscrito(e.target.value)} maxLength={500} disabled={ocupado}
            placeholder="…o escríbelo aquí" aria-label="Escribe tu pregunta"
            className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
          <Button type="submit" size="icon" aria-label="Enviar" disabled={ocupado || !escrito.trim()}>
            <Send />
          </Button>
        </form>
      </footer>
    </section>
  );
}
