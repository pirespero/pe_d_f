import { cabecalhosGemini, WORKER_URL } from './account'
import { vozSegura } from './validation'

export type TipoFalaTts = "leitura" | "persona";

interface RespostaWorkerTts {
  mimeType?: string;
  data: string;
  voz?: string;
  codigo?: string;
  erro?: string;
}

export class ErroWorkerTts extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ErroWorkerTts";
    this.status = status;
  }
}

const DB_NAME = "pe_d_f_tts_cache";
const STORE_NAME = "audios";
const DB_VERSION = 1;

const ATRASO_RETRY_TTS_MS = 1500;
const TIMEOUT_FETCH_TTS_MS = 25_000;
const CACHE_MEMORIA_PERSONA_MAXIMO = 64;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let audioAtual: HTMLAudioElement | null = null;
let objectUrlAtual: string | null = null;
let audiosPersonaAtivos = 0;
let vozTtsAtual = "Puck"
const cacheMemoriaPersona = new Map<string, Blob>();
let requisicaoWorkerAtiva: {
  tipo: TipoFalaTts;
  controlador: AbortController;
  terminou: Promise<void>;
  concluir: () => void;
} | null = null;

function atualizarVolumeAudioLeitura(): void {
  if (audioAtual) {
    audioAtual.volume = audiosPersonaAtivos > 0 ? 0.35 : 1;
  }
}

function aguardarRequisicaoWorker(
  requisicao: NonNullable<typeof requisicaoWorkerAtiva>,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const limparListener = () => signal.removeEventListener("abort", aoAbortar);
    const aoAbortar = () => {
      limparListener();
      reject(new DOMException("A operação foi abortada.", "AbortError"));
    };

    if (signal.aborted) {
      aoAbortar();
      return;
    }

    signal.addEventListener("abort", aoAbortar, { once: true });
    requisicao.terminou.then(() => {
      limparListener();
      resolve();
    });
  });
}

async function reservarWorker(
  tipo: TipoFalaTts,
  signal: AbortSignal,
  controlador: AbortController,
): Promise<() => void> {
  while (requisicaoWorkerAtiva !== null) {
    const ativa = requisicaoWorkerAtiva;
    if (tipo === "persona") {
      throw new DOMException(
        "A síntese do PDF tem prioridade sobre comentários.",
        "AbortError",
      );
    }
    if (ativa.tipo === "persona") {
      ativa.controlador.abort();
    }
    await aguardarRequisicaoWorker(ativa, signal);
  }

  if (signal.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }

  let concluir = () => {};
  const terminou = new Promise<void>((resolve) => {
    concluir = resolve;
  });
  const requisicao = { tipo, controlador, terminou, concluir };
  requisicaoWorkerAtiva = requisicao;

  return () => {
    if (requisicaoWorkerAtiva === requisicao) {
      requisicaoWorkerAtiva = null;
    }
    concluir();
  };
}

function abrirDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });

  return dbPromise;
}

async function lerCache(chave: string): Promise<Blob | null> {
  const db = await abrirDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(chave);
      req.onsuccess = () => {
        const valor = req.result as unknown;
        resolve(valor instanceof Blob ? valor : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function salvarCache(chave: string, blob: Blob): Promise<void> {
  const db = await abrirDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(blob, chave);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function gerarChave(
  texto: string,
  tipo: TipoFalaTts,
  identidadeCache?: string,
): Promise<string> {
  const chaveGemini = cabecalhosGemini()["X-Gemini-Key"] ?? "";
  const bruto = [
    tipo,
    identidadeCache ?? "",
    vozTtsAtual,
    chaveGemini,
    texto.trim(),
  ].join("::");
  const bytes = new TextEncoder().encode(bruto);
  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return `${tipo}_${hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function salvarCacheMemoriaPersona(chave: string, blob: Blob): void {
  cacheMemoriaPersona.delete(chave);
  cacheMemoriaPersona.set(chave, blob);
  if (cacheMemoriaPersona.size > CACHE_MEMORIA_PERSONA_MAXIMO) {
    const chaveMaisAntiga = cacheMemoriaPersona.keys().next().value;
    if (chaveMaisAntiga !== undefined) {
      cacheMemoriaPersona.delete(chaveMaisAntiga);
    }
  }
}

async function buscarAudioCache(
  texto: string,
  tipo: TipoFalaTts,
  identidadeCache?: string,
): Promise<{ chave: string; blob: Blob | null }> {
  const chave = await gerarChave(texto, tipo, identidadeCache);
  if (tipo === "persona") {
    const emMemoria = cacheMemoriaPersona.get(chave);
    if (emMemoria) {
      return { chave, blob: emMemoria };
    }
  }

  let blob = await lerCache(chave);
  if (!blob && identidadeCache) {
    const chaveAnterior = await gerarChave(texto, tipo);
    blob = await lerCache(chaveAnterior);
    if (blob) {
      void salvarCache(chave, blob);
    }
  }
  if (blob && tipo === "persona") {
    salvarCacheMemoriaPersona(chave, blob);
  }
  return { chave, blob };
}

export async function obterAudioTtsCacheado(
  texto: string,
  tipo: TipoFalaTts,
  identidadeCache?: string,
  signal?: AbortSignal,
): Promise<Blob | null> {
  if (signal?.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }
  const { blob } = await buscarAudioCache(texto.trim(), tipo, identidadeCache);
  if (signal?.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }
  return blob;
}

function base64ParaBytes(base64: string): Uint8Array {
  const binario = atob(base64);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) {
    bytes[i] = binario.charCodeAt(i);
  }
  return bytes;
}

function paraBlobTocavel(base64: string, mimeType: string): Blob {
  const bytes = base64ParaBytes(base64);
  const mimeLower = mimeType.toLowerCase();

  if (mimeLower.includes("l16") || mimeLower.includes("pcm")) {
    const matchRate = mimeLower.match(/rate=(\d+)/);
    const sampleRate = matchRate?.[1] ? Number(matchRate[1]) : 24000;
    const header = new ArrayBuffer(44);
    const view = new DataView(header);

    const escreverAscii = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) {
        view.setUint8(offset + i, s.charCodeAt(i));
      }
    };

    escreverAscii(0, "RIFF");
    view.setUint32(4, 36 + bytes.byteLength, true);
    escreverAscii(8, "WAVE");
    escreverAscii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    escreverAscii(36, "data");
    view.setUint32(40, bytes.byteLength, true);

    return new Blob([header, Uint8Array.from(bytes)], { type: "audio/wav" });
  }

  return new Blob([Uint8Array.from(bytes)], { type: mimeType || "audio/mpeg" });
}

function aguardarRetry(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("A operação foi abortada.", "AbortError"));
      return;
    }

    const temporizador = window.setTimeout(() => {
      signal?.removeEventListener("abort", aoAbortar);
      resolve();
    }, ATRASO_RETRY_TTS_MS);
    const aoAbortar = () => {
      window.clearTimeout(temporizador);
      signal?.removeEventListener("abort", aoAbortar);
      reject(new DOMException("A operação foi abortada.", "AbortError"));
    };
    signal?.addEventListener("abort", aoAbortar, { once: true });
    if (signal?.aborted) aoAbortar();
  });
}

async function mensagemErroWorker(resp: Response): Promise<string> {
  const corpo = await resp.text();
  if (!corpo) return resp.statusText || "Resposta sem mensagem de erro.";

  try {
    const dados = JSON.parse(corpo) as Partial<RespostaWorkerTts>;
    return dados.erro ?? dados.codigo ?? corpo;
  } catch {
    return corpo;
  }
}

export function workerTtsConfigurado(): boolean {
  return WORKER_URL.length > 0;
}

export function definirVozTts(voz: unknown): void {
  vozTtsAtual = vozSegura(voz);
}

export async function limparCacheLocalTts(): Promise<void> {
  cacheMemoriaPersona.clear();
  pararAudioTts();
  const db = await abrirDb();
  dbPromise = null;
  db?.close();
  if (typeof indexedDB === "undefined") {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error("Não foi possível limpar o cache de áudio."));
    request.onblocked = () =>
      reject(new Error("Feche outras abas do Lector para limpar o cache de áudio."));
  });
}

export async function obterComentarioDoWorker(
  texto: string,
  humor: string,
  titulo?: string,
  signal?: AbortSignal,
  contexto?: { pagina: number; indiceTrecho: number },
): Promise<string> {
  const limpo = texto.trim();
  if (!limpo) {
    throw new Error("Texto vazio para comentário.");
  }
  if (!WORKER_URL) {
    throw new Error("VITE_TTS_WORKER_URL não configurada.");
  }
  if (signal?.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }

  const controlador = new AbortController();
  let expirou = false;
  const abortarPorSinal = () => controlador.abort();
  signal?.addEventListener("abort", abortarPorSinal, { once: true });
  const temporizador = window.setTimeout(() => {
    expirou = true;
    controlador.abort();
  }, TIMEOUT_FETCH_TTS_MS);
  let liberarWorker: (() => void) | null = null;

  try {
    liberarWorker = await reservarWorker(
      "persona",
      controlador.signal,
      controlador,
    );
    const resposta = await fetch(
      `${WORKER_URL.replace(/\/+$/, "")}/comentar`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...cabecalhosGemini(),
        },
        body: JSON.stringify({
          texto: limpo,
          humor: humor === "semFiltro" ? "semifiltro" : humor,
          titulo,
        }),
        signal: controlador.signal,
      },
    );
    const dados = (await resposta.json()) as {
      comentario?: unknown;
      erro?: unknown;
    };
    if (!resposta.ok) {
      const mensagem =
        typeof dados.erro === "string"
          ? dados.erro
          : `Resposta HTTP ${resposta.status}.`;
      throw new ErroWorkerTts(mensagem, resposta.status);
    }
    if (typeof dados.comentario !== "string" || !dados.comentario.trim()) {
      throw new ErroWorkerTts("Resposta sem comentário.", resposta.status);
    }
    return dados.comentario.trim();
  } catch (erro) {
    if (expirou) {
      const erroTimeout = new ErroWorkerTts("timeout", 0);
      console.warn("Worker /comentar excedeu o timeout.", {
        pagina: contexto?.pagina,
        indiceTrecho: contexto?.indiceTrecho,
        statusHttp: "timeout",
      });
      throw erroTimeout;
    }
    if (signal?.aborted) {
      throw new DOMException("A operação foi abortada.", "AbortError");
    }
    if (erro instanceof Error && erro.name === "AbortError") {
      throw erro;
    }
    console.warn("Worker /comentar falhou.", {
      pagina: contexto?.pagina,
      indiceTrecho: contexto?.indiceTrecho,
      statusHttp: erro instanceof ErroWorkerTts ? erro.status : "indisponível",
      motivo: erro instanceof Error ? erro.message : String(erro),
    });
    throw erro;
  } finally {
    window.clearTimeout(temporizador);
    signal?.removeEventListener("abort", abortarPorSinal);
    liberarWorker?.();
  }
}

export async function obterAudioTts(
  texto: string,
  tipo: TipoFalaTts,
  signal?: AbortSignal,
  contexto?: { pagina: number; indiceTrecho: number },
  identidadeCache?: string,
): Promise<{ blob: Blob; origem: "cache" | "rede" }> {
  const limpo = texto.trim();
  if (!limpo) {
    throw new Error("Texto vazio para síntese.");
  }

  if (signal?.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }

  const { chave, blob: emCache } = await buscarAudioCache(
    limpo,
    tipo,
    identidadeCache,
  );
  if (signal?.aborted) {
    throw new DOMException("A operação foi abortada.", "AbortError");
  }
  if (emCache) {
    return { blob: emCache, origem: "cache" };
  }

  if (!WORKER_URL) {
    throw new Error("VITE_TTS_WORKER_URL não configurada.");
  }

  let tentativa = 0;
  let resp: Response;
  let data: RespostaWorkerTts | undefined;
  while (true) {
    const controlador = new AbortController();
    let expirou = false;
    let mensagem = "";
    const abortarPorSinal = () => controlador.abort();
    signal?.addEventListener("abort", abortarPorSinal, { once: true });
    const temporizador = window.setTimeout(() => {
      expirou = true;
      controlador.abort();
    }, TIMEOUT_FETCH_TTS_MS);
    let liberarWorker: (() => void) | null = null;

    try {
      liberarWorker = await reservarWorker(
        tipo,
        controlador.signal,
        controlador,
      );
      resp = await fetch(WORKER_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...cabecalhosGemini(),
        },
        body: JSON.stringify({ texto: limpo, tipo, voz: vozTtsAtual }),
        signal: controlador.signal,
      });
      if (resp.ok) {
        data = (await resp.json()) as RespostaWorkerTts;
      } else {
        mensagem = await mensagemErroWorker(resp);
      }
    } catch (erro) {
      if (expirou) {
        const erroTimeout = new ErroWorkerTts("timeout", 0);
        console.warn("Worker TTS falhou.", {
          pagina: contexto?.pagina,
          indiceTrecho: contexto?.indiceTrecho,
          statusHttp: "timeout",
          motivo: erroTimeout.message,
        });
        throw erroTimeout;
      }
      if (signal?.aborted) {
        console.warn("Requisição ao Worker TTS cancelada manualmente.", {
          pagina: contexto?.pagina,
          indiceTrecho: contexto?.indiceTrecho,
          statusHttp: "abort_manual",
          motivo: "abort_manual_usuario",
        });
        throw new DOMException("A operação foi abortada.", "AbortError");
      }
      throw erro;
    } finally {
      window.clearTimeout(temporizador);
      signal?.removeEventListener("abort", abortarPorSinal);
      liberarWorker?.();
    }

    if (signal?.aborted) {
      throw new DOMException("A operação foi abortada.", "AbortError");
    }

    if (resp.ok) break;

    console.warn("Worker TTS falhou.", {
      pagina: contexto?.pagina,
      indiceTrecho: contexto?.indiceTrecho,
      statusHttp: resp.status,
      motivo: mensagem,
    });
    const podeRepetir =
      tipo === "leitura" &&
      (resp.status === 429 || (resp.status >= 500 && resp.status <= 599));
    if (!podeRepetir || tentativa >= 1) {
      throw new ErroWorkerTts(
        resp.status === 429 ? `QUOTA_EXCEDIDA: ${mensagem}` : mensagem,
        resp.status,
      );
    }
    tentativa += 1;
    await aguardarRetry(signal);
  }

  if (!data?.data) {
    throw new ErroWorkerTts("TTS_SEM_AUDIO", resp.status);
  }

  const blob = paraBlobTocavel(data.data, data.mimeType ?? "audio/mpeg");
  if (tipo === "persona") {
    salvarCacheMemoriaPersona(chave, blob);
  }
  void salvarCache(chave, blob);
  return { blob, origem: "rede" };
}

export function pararAudioTts(): void {
  if (audioAtual) {
    audioAtual.onended = null;
    audioAtual.onerror = null;
    audioAtual.ontimeupdate = null;
    audioAtual.pause();
    audioAtual.src = "";
    audioAtual = null;
  }
  if (objectUrlAtual) {
    URL.revokeObjectURL(objectUrlAtual);
    objectUrlAtual = null;
  }
}

export function atualizarVelocidadeAudio(velocidade: number): void {
  if (audioAtual) {
    audioAtual.playbackRate = velocidade;
  }
}

export interface OpcoesReproducao {
  blob: Blob;
  velocidade: number;
  onInicio?: () => void;
  onProgresso?: (fracao: number) => void;
  onFim: () => void;
  onErro: (erro: unknown) => void;
}

export async function tocarBlobAudio(opcoes: OpcoesReproducao): Promise<void> {
  pararAudioTts();

  const url = URL.createObjectURL(opcoes.blob);
  const audio = new Audio(url);
  audio.preservesPitch = true;
  audio.playbackRate = opcoes.velocidade;
  audio.volume = audiosPersonaAtivos > 0 ? 0.35 : 1;

  audioAtual = audio;
  objectUrlAtual = url;

  audio.onplay = () => opcoes.onInicio?.();
  audio.ontimeupdate = () => {
    if (opcoes.onProgresso && Number.isFinite(audio.duration) && audio.duration > 0) {
      opcoes.onProgresso(Math.min(1, audio.currentTime / audio.duration));
    }
  };
  audio.onended = () => {
    if (audioAtual === audio) {
      pararAudioTts();
    }
    opcoes.onFim();
  };
  audio.onerror = (erro) => {
    if (audioAtual === audio) {
      pararAudioTts();
    }
    opcoes.onErro(erro);
  };

  try {
    await audio.play();
  } catch (erro) {
    if (audioAtual === audio) {
      pararAudioTts();
    }
    opcoes.onErro(erro);
  }
}

export function tocarBlobAudioIndependente(
  blob: Blob,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new DOMException("A operação foi abortada.", "AbortError"),
    );
  }

  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);

  return new Promise<void>((resolve, reject) => {
    let finalizado = false;
    let registradoComoAtivo = false;

    const finalizar = (erro?: unknown) => {
      if (finalizado) return;
      finalizado = true;
      signal?.removeEventListener("abort", aoAbortar);
      audio.onplay = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);

      if (registradoComoAtivo) {
        audiosPersonaAtivos = Math.max(0, audiosPersonaAtivos - 1);
        atualizarVolumeAudioLeitura();
      }

      if (erro !== undefined) {
        reject(erro);
      } else {
        resolve();
      }
    };

    const aoAbortar = () => {
      finalizar(new DOMException("A operação foi abortada.", "AbortError"));
    };

    audio.onplay = () => {
      if (finalizado || registradoComoAtivo) return;
      registradoComoAtivo = true;
      audiosPersonaAtivos += 1;
      atualizarVolumeAudioLeitura();
    };
    audio.onended = () => finalizar();
    audio.onerror = () =>
      finalizar(new Error("Não foi possível reproduzir o comentário neural."));
    signal?.addEventListener("abort", aoAbortar, { once: true });

    if (signal?.aborted) {
      aoAbortar();
      return;
    }

    void audio.play().catch(finalizar);
  });
}
