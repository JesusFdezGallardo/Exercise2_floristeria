"use client";
// Voz del asistente, copiada del agente de voz del calendario:
// - Whisper DENTRO del navegador (public/whisper-worker.js, Transformers.js): el audio no sale del equipo, solo el texto.
// - La respuesta se lee con speechSynthesis (voz es-ES, local si la hay).
// El modelo (~150 MB) se descarga la primera vez que se abre el asistente, no al entrar en la tienda.
const MODELO_WHISPER = process.env.NEXT_PUBLIC_WHISPER_MODELO || "onnx-community/whisper-base";

let worker: Worker | null = null;
let alCambiar: (estado: string) => void = () => {};

// Arranca la descarga (una sola vez) e informa del progreso: "Descargando la voz: 40 de 150 MB"
export function prepararWhisper(cambio: (estado: string) => void) {
  alCambiar = cambio;
  if (worker) return;
  worker = new Worker("/whisper-worker.js", { type: "module" });
  worker.onmessage = ({ data }) => avisar(data);
  worker.postMessage({ tipo: "cargar", modelo: MODELO_WHISPER });
}

function avisar(data: { tipo: string; mb?: number; total_mb?: number; error?: string }) {
  if (data.tipo === "progreso") alCambiar(`Descargando la voz: ${data.mb} de ${data.total_mb} MB`);
  if (data.tipo === "listo") alCambiar("");
  if (data.tipo === "error") alCambiar(`La voz no ha cargado: ${data.error}`);
}

// El navegador decodifica el webm/opus y lo remuestrea a 16 kHz mono, lo que espera Whisper
export async function a16kHz(audio: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(await audio.arrayBuffer());
    return buf.getChannelData(0);
  } finally {
    ctx.close();
  }
}

export function transcribir(audio: Float32Array): Promise<string> {
  return new Promise((ok, mal) => {
    if (!worker) return mal(new Error("La voz todavía no está preparada."));
    const w = worker;
    w.onmessage = ({ data }) => {
      if (data.tipo === "progreso" || data.tipo === "listo") return avisar(data);
      w.onmessage = ({ data: d }) => avisar(d);
      if (data.tipo === "texto") ok(data.texto);
      else mal(new Error(`No he podido entender el audio: ${data.error}`));
    };
    w.postMessage({ tipo: "transcribir", modelo: MODELO_WHISPER, audio }, [audio.buffer]);
  });
}

export function hablar(texto: string) {
  if (!("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = "es-ES";
  u.rate = 1.05;
  // es-ES y, si la hay, LOCAL: las voces "Online (Natural)" de Edge mandan el texto a Microsoft
  const voces = speechSynthesis.getVoices();
  const voz = voces.find((v) => v.lang === "es-ES" && v.localService) ?? voces.find((v) => v.lang === "es-ES") ?? voces.find((v) => v.lang.startsWith("es"));
  if (voz) u.voice = voz;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
