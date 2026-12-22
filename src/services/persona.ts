import {
  sortearFala,
  resetarHistoricoFalas,
  type ContextoFala,
  type GatilhoFala,
  type HumorPersona,
} from './falas'

export type { ContextoFala, GatilhoFala } from './falas'

const COOLDOWN_MS = 45_000
const LIMITE_POR_SESSAO = 6

let ultimaFalaEm = 0
let falasNaSessao = 0

export function sortearComentario(
  gatilho: GatilhoFala,
  humor: HumorPersona,
  contexto: ContextoFala = {},
  agora = Date.now(),
): string | null {
  if (humor === 'mudo' || falasNaSessao >= LIMITE_POR_SESSAO) {
    return null
  }
  if (ultimaFalaEm > 0 && agora - ultimaFalaEm < COOLDOWN_MS) {
    return null
  }

  const fala = sortearFala(gatilho, humor, contexto)
  if (fala === null) {
    return null
  }

  ultimaFalaEm = agora
  falasNaSessao += 1
  return fala
}

export function resetarSessaoPersona(): void {
  ultimaFalaEm = 0
  falasNaSessao = 0
  resetarHistoricoFalas()
}
