import {
  sortearFala,
  resetarHistoricoFalas,
  type ContextoFala,
  type GatilhoFala,
  type HumorPersona,
} from './falas'
import {
  obterComentarioDoWorker,
  obterAudioTts,
  obterAudioTtsCacheado,
  tocarBlobAudioIndependente,
  ErroWorkerTts,
} from './tts'
import { limparTexto } from './textProcessing'

export type { ContextoFala, GatilhoFala } from './falas'

export async function obterAudioPersona(
  texto: string,
  signal?: AbortSignal,
  contexto?: { pagina: number; indiceTrecho: number },
  humor: HumorPersona = 'acida',
): Promise<{ blob: Blob; origem: 'cache' | 'rede' }> {
  return obterAudioTts(
    texto,
    'persona',
    signal,
    contexto,
    `humor:${humor}`,
  )
}

interface OpcoesComentarioPersona {
  humor: HumorPersona
  signal?: AbortSignal
  contexto?: { pagina: number; indiceTrecho: number }
  somenteCache?: boolean
  aoIniciar?: () => void
}

export async function falarComentarioPersona(
  texto: string,
  opcoes: OpcoesComentarioPersona,
): Promise<boolean> {
  const identidadeCache = `humor:${opcoes.humor}`
  let blob: Blob
  if (opcoes.somenteCache) {
    const audioCacheado = await obterAudioTtsCacheado(
      texto,
      'persona',
      identidadeCache,
      opcoes.signal,
    )
    if (audioCacheado === null) {
      return false
    }
    blob = audioCacheado
  } else {
    const audio = await obterAudioPersona(
      texto,
      opcoes.signal,
      opcoes.contexto,
      opcoes.humor,
    )
    blob = audio.blob
  }
  if (opcoes.signal?.aborted) {
    return false
  }
  opcoes.aoIniciar?.()
  await tocarBlobAudioIndependente(blob, opcoes.signal)
  return true
}

interface OpcoesComentarioLivro {
  humor: HumorPersona
  titulo?: string
  signal?: AbortSignal
  contexto?: { pagina: number; indiceTrecho: number }
  aoPreparar?: (comentario: string) => void
  aoAviso?: (aviso: string) => void
}

const PREFIXO_CACHE_COMENTARIO = 'pe-d-f:comentario:'
const comentariosContextuaisMemoria = new Map<string, string>()
const LIMITE_CACHE_COMENTARIO_MEMORIA = 64

async function gerarChaveComentarioLivro(
  texto: string,
  humor: HumorPersona,
  titulo: string,
): Promise<string> {
  const conteudo = JSON.stringify([texto, humor, titulo])
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(conteudo),
  )
  const hexadecimal = Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return `${PREFIXO_CACHE_COMENTARIO}${hexadecimal}`
}

function lerComentarioLivroCache(chave: string): string | null {
  const emMemoria = comentariosContextuaisMemoria.get(chave)
  if (emMemoria) {
    return emMemoria
  }
  try {
    const salvo = localStorage.getItem(chave)
    if (salvo && salvo.length <= 260) {
      comentariosContextuaisMemoria.set(chave, salvo)
      return salvo
    }
  } catch (erro) {
    console.warn('Não foi possível ler o cache local de comentários.', erro)
  }
  return null
}

function salvarComentarioLivroCache(chave: string, comentario: string): void {
  comentariosContextuaisMemoria.delete(chave)
  comentariosContextuaisMemoria.set(chave, comentario)
  if (comentariosContextuaisMemoria.size > LIMITE_CACHE_COMENTARIO_MEMORIA) {
    const chaveMaisAntiga = comentariosContextuaisMemoria.keys().next().value
    if (chaveMaisAntiga !== undefined) {
      comentariosContextuaisMemoria.delete(chaveMaisAntiga)
    }
  }
  try {
    localStorage.setItem(chave, comentario)
  } catch (erro) {
    console.warn('Não foi possível persistir o cache local de comentários.', erro)
  }
}

export function limparCacheComentarios(): void {
  comentariosContextuaisMemoria.clear()
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const chave = localStorage.key(index)
    if (chave?.startsWith(PREFIXO_CACHE_COMENTARIO)) {
      localStorage.removeItem(chave)
    }
  }
}

export async function falarSobreTrechoDoLivro(
  textoDaPagina: string,
  opcoes: OpcoesComentarioLivro,
): Promise<void> {
  const trechoLimpo = limparTexto(textoDaPagina).slice(0, 500)
  if (!trechoLimpo) {
    throw new Error('Não há texto para comentar nesta página.')
  }
  if (opcoes.humor === 'mudo') {
    throw new Error('A persona está desativada.')
  }

  const titulo = opcoes.titulo?.trim().slice(0, 120) ?? ''
  const chave = await gerarChaveComentarioLivro(
    trechoLimpo,
    opcoes.humor,
    titulo,
  )
  let comentario = lerComentarioLivroCache(chave)
  if (comentario === null) {
    comentario = await obterComentarioDoWorker(
      trechoLimpo,
      opcoes.humor,
      titulo,
      opcoes.signal,
      opcoes.contexto,
    )
    salvarComentarioLivroCache(chave, comentario)
  }

  if (opcoes.signal?.aborted) {
    return
  }
  opcoes.aoPreparar?.(comentario)

  let blob: Blob
  try {
    const audio = await obterAudioTts(
      comentario,
      'persona',
      opcoes.signal,
      opcoes.contexto,
      `humor:${opcoes.humor}`,
    )
    blob = audio.blob
  } catch (erro) {
    if (erro instanceof ErroWorkerTts && erro.status === 429) {
      opcoes.aoAviso?.(
        'O comentário está pronto, mas a cota de voz acabou por enquanto.',
      )
      return
    }
    throw erro
  }
  if (opcoes.signal?.aborted) {
    return
  }
  await tocarBlobAudioIndependente(blob, opcoes.signal)
}

const COOLDOWN_MS = 45_000
const LIMITE_POR_SESSAO = 6

let ultimaFalaEm = 0
let falasNaSessao = 0

export function sortearComentario(
  gatilho: GatilhoFala,
  humor: HumorPersona,
  contexto: ContextoFala = {},
  agora = Date.now(),
  opcoes: { ignorarCooldown?: boolean; ignorarLimite?: boolean } = {},
): string | null {
  if (
    humor === 'mudo' ||
    (!opcoes.ignorarLimite && falasNaSessao >= LIMITE_POR_SESSAO)
  ) {
    return null
  }
  if (
    !opcoes.ignorarCooldown &&
    ultimaFalaEm > 0 &&
    agora - ultimaFalaEm < COOLDOWN_MS
  ) {
    return null
  }

  const fala = sortearFala(gatilho, humor, contexto)
  if (fala === null) {
    return null
  }

  ultimaFalaEm = agora
  if (!opcoes.ignorarLimite) {
    falasNaSessao += 1
  }
  return fala
}

export function resetarSessaoPersona(): void {
  ultimaFalaEm = 0
  falasNaSessao = 0
  resetarHistoricoFalas()
}
