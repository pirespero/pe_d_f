export const VOZES_DISPONIVEIS = [
  'Puck',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
] as const

export type VozDisponivel = (typeof VOZES_DISPONIVEIS)[number]

export function vozDisponivel(voz: unknown): voz is VozDisponivel {
  return (
    typeof voz === 'string' &&
    VOZES_DISPONIVEIS.some((opcao) => opcao === voz)
  )
}

export function vozSegura(voz: unknown): VozDisponivel {
  return vozDisponivel(voz) ? voz : 'Puck'
}

export function validarNome(nome: string): string | null {
  if (nome.trim().length === 0) return 'Informe seu nome.'
  if (nome.trim().length > 100) {
    return 'O nome deve ter no máximo 100 caracteres.'
  }
  return null
}

export function validarEmail(email: string): string | null {
  const normalizado = email.trim()
  if (normalizado.length === 0) return 'Informe seu e-mail.'
  if (normalizado.length > 254) {
    return 'O e-mail deve ter no máximo 254 caracteres.'
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizado)) {
    return 'Informe um e-mail válido.'
  }
  return null
}

export function validarSenhaCadastro(senha: string): string | null {
  if (senha.length < 8) {
    return 'A senha deve ter pelo menos 8 caracteres.'
  }
  if (senha.length > 256) {
    return 'A senha deve ter no máximo 256 caracteres.'
  }
  return null
}

export function validarSenhaLogin(senha: string): string | null {
  if (senha.length === 0) return 'Informe sua senha.'
  if (senha.length > 256) {
    return 'A senha deve ter no máximo 256 caracteres.'
  }
  return null
}
