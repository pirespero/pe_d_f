import assert from 'node:assert/strict'
import test from 'node:test'
import {
  validarEmail,
  validarNome,
  validarSenhaCadastro,
  vozDisponivel,
  vozSegura,
  VOZES_DISPONIVEIS,
} from '../src/services/validation.ts'

test('senha de cadastro aceita limites de 8 a 256 caracteres', () => {
  assert.equal(validarSenhaCadastro('a'.repeat(8)), null)
  assert.equal(validarSenhaCadastro('a'.repeat(256)), null)
  assert.equal(validarSenhaCadastro('a'.repeat(7)), 'A senha deve ter pelo menos 8 caracteres.')
  assert.equal(validarSenhaCadastro('a'.repeat(257)), 'A senha deve ter no máximo 256 caracteres.')
})

test('validacao de nome e e-mail trata vazio, limites e formato', () => {
  assert.equal(validarNome('  '), 'Informe seu nome.')
  assert.equal(validarNome('a'.repeat(101)), 'O nome deve ter no máximo 100 caracteres.')
  assert.equal(validarNome(' Leitor '), null)

  assert.equal(validarEmail('  '), 'Informe seu e-mail.')
  assert.equal(validarEmail('a'.repeat(250) + '@b.co'), 'O e-mail deve ter no máximo 254 caracteres.')
  assert.equal(validarEmail('nao-e-email'), 'Informe um e-mail válido.')
  assert.equal(validarEmail(' leitor@example.com '), null)
})

test('somente as vozes seguras sao aceitas; valores antigos usam Puck', () => {
  assert.deepEqual(VOZES_DISPONIVEIS, ['Puck', 'Kore', 'Fenrir', 'Leda', 'Orus'])
  for (const voz of VOZES_DISPONIVEIS) {
    assert.equal(vozDisponivel(voz), true)
    assert.equal(vozSegura(voz), voz)
  }

  for (const voz of ['Aoede', 'Charon', 'old-voice', '', null, 42]) {
    assert.equal(vozDisponivel(voz), false)
    assert.equal(vozSegura(voz), 'Puck')
  }
})
