import {
  sortearFala,
  resetarHistoricoFalas,
  type ContextoFala,
  type GatilhoFala,
  type HumorPersona,
} from './falas'
import {
  obterAudioTts,
  obterAudioTtsCacheado,
  tocarBlobAudioIndependente,
} from './tts'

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
