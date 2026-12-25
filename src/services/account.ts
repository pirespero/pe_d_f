export interface Usuario {
  id: string;
  nome: string;
  email: string;
}

export interface ProgressoRemoto {
  titulo_pdf: string;
  pagina_atual: number;
  total_paginas: number;
  atualizado_em: string;
}

export interface PreferenciasRemotas {
  tema: string;
  voz: string;
  velocidade: number;
  humor_persona: string;
}

export class WorkerApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'WorkerApiError';
    this.status = status;
  }
}

const workerUrlConfigurada =
  (import.meta.env.VITE_TTS_WORKER_URL as string | undefined)?.trim() ?? ''
export const WORKER_URL =
  workerUrlConfigurada || 'https://pe-d-f-tts.rodolfoapires1.workers.dev'
const TOKEN_STORAGE_KEY = 'lector:session-token'
const GEMINI_KEY_STORAGE_KEY = 'lector:gemini-key'

export function obterTokenSessao(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function salvarTokenSessao(token: string | null): void {
  if (token === null) {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      return
    }
    return
  }
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    throw new Error('Não foi possível salvar a sessão neste navegador.')
  }
}

export function obterChaveGemini(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function salvarChaveGemini(chave: string): void {
  try {
    if (chave) {
      localStorage.setItem(GEMINI_KEY_STORAGE_KEY, chave)
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE_KEY)
    }
  } catch {
    throw new Error('Não foi possível salvar a chave neste navegador.')
  }
}

export function cabecalhosGemini(): Record<string, string> {
  const chave = obterChaveGemini().trim()
  return chave ? { 'X-Gemini-Key': chave } : {}
}

export async function workerRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  const token = obterTokenSessao()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`${WORKER_URL.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers,
  })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const erro =
      typeof data === 'object' && data !== null && 'erro' in data
        ? data.erro
        : null
    const message =
      typeof erro === 'string'
        ? erro
        : `A solicitação falhou (${response.status}).`
    throw new WorkerApiError(message, response.status)
  }
  return data as T
}
