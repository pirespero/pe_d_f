import {
  sortearFala,
  resetarHistoricoFalas,
  type ContextoFala,
  type GatilhoFala,
  type HumorPersona,
} from './falas'
import { obterAudioTts, tocarBlobAudioIndependente } from './tts'

export type { ContextoFala, GatilhoFala } from './falas'

export async function obterAudioPersona(
  texto: string,
  signal?: AbortSignal,
  contexto?: { pagina: number; indiceTrecho: number },
): Promise<{ blob: Blob; origem: 'cache' | 'rede' }> {
  return obterAudioTts(texto, 'persona', signal, contexto)
}

export async function falarComentarioPersona(
  texto: string,
  signal?: AbortSignal,
  contexto?: { pagina: number; indiceTrecho: number },
): Promise<void> {
  const { blob } = await obterAudioPersona(texto, signal, contexto)
  await tocarBlobAudioIndependente(blob, signal)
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
