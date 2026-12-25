import { Util } from 'pdfjs-dist'
import type { PageViewport } from 'pdfjs-dist'

const ABREVIACOES = [
  'sr.',
  'sra.',
  'dr.',
  'dra.',
  'prof.',
  'profa.',
  'av.',
  'ltda.',
  'pág.',
  'cap.',
  'art.',
]

export interface RectPercentual {
  x: number
  y: number
  w: number
  h: number
}

export interface TrechoPdf {
  textoLimpo: string
  rects: RectPercentual[]
}

interface ParteDeLinha {
  texto: string
  inicio: number
  fim: number
  x: number
  y: number
  w: number
  h: number
}

interface LinhaPosicionada {
  texto: string
  partes: ParteDeLinha[]
  topo: number
  base: number
  esquerda: number
  direita: number
  altura: number
  inicioTexto: number
}

interface TextoPdfItem {
  str: string
  transform: number[]
  width: number
  height: number
  hasEOL: boolean
}

export function limparTexto(texto: string): string {
  return texto
    .replace(/(\p{L})-[ \t]*\r?\n[ \t]*(\p{Ll})/gu, '$1$2')
    .replace(/\u00ad/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function terminaComAbreviacao(trecho: string): boolean {
  const ultimaPalavra = trecho.trim().split(' ').pop()?.toLowerCase() ?? ''
  return ABREVIACOES.includes(ultimaPalavra)
}

function ehItemDeTexto(item: unknown): item is TextoPdfItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    'transform' in item &&
    'width' in item &&
    'height' in item &&
    'hasEOL' in item &&
    typeof item.str === 'string' &&
    Array.isArray(item.transform) &&
    typeof item.width === 'number' &&
    typeof item.height === 'number' &&
    typeof item.hasEOL === 'boolean'
  )
}

function criarLinhas(
  itens: readonly unknown[],
  viewport: PageViewport,
): LinhaPosicionada[] {
  const linhas: LinhaPosicionada[] = []
  let forcarNovaLinha = false

  for (const item of itens) {
    if (!ehItemDeTexto(item) || item.str.trim() === '') {
      continue
    }

    const matriz = Util.transform(viewport.transform, item.transform)
    const x = matriz[4] ?? 0
    const linhaBase = matriz[5] ?? 0
    const alturaTransformada = Math.hypot(matriz[2] ?? 0, matriz[3] ?? 0)
    const escala = Math.hypot(
      viewport.transform[0] ?? 0,
      viewport.transform[1] ?? 0,
    )
    const altura = Math.max(
      alturaTransformada,
      Math.abs(item.height) * escala,
      1,
    )
    const largura = Math.max(Math.abs(item.width) * escala, 1)
    const topo = linhaBase - altura
    const linhaAtual = linhas[linhas.length - 1]
    const mesmaLinha =
      linhaAtual !== undefined &&
      !forcarNovaLinha &&
      Math.abs(linhaAtual.base - linhaBase) <= Math.max(altura * 0.65, 2)

    if (!mesmaLinha) {
      linhas.push({
        texto: '',
        partes: [],
        topo,
        base: linhaBase,
        esquerda: x,
        direita: x + largura,
        altura,
        inicioTexto: 0,
      })
    }

    const linha = linhas[linhas.length - 1]
    if (linha === undefined) {
      continue
    }

    const anterior = linha.partes[linha.partes.length - 1]
    const gap = anterior === undefined ? 0 : x - (anterior.x + anterior.w)
    const separador =
      anterior !== undefined &&
      !anterior.texto.endsWith(' ') &&
      !item.str.startsWith(' ') &&
      gap > Math.max(1.5, linha.altura * 0.12)
        ? ' '
        : ''
    const inicio = linha.texto.length + separador.length
    const fim = inicio + item.str.length

    linha.texto += separador + item.str
    linha.partes.push({
      texto: item.str,
      inicio,
      fim,
      x,
      y: topo,
      w: largura,
      h: altura,
    })
    linha.topo = Math.min(linha.topo, topo)
    linha.base = Math.max(linha.base, linhaBase)
    linha.esquerda = Math.min(linha.esquerda, x)
    linha.direita = Math.max(linha.direita, x + largura)
    linha.altura = Math.max(linha.altura, altura)
    forcarNovaLinha = item.hasEOL
  }

  return linhas
}

function removerHifenDeQuebra(linha: LinhaPosicionada): void {
  const parte = linha.partes[linha.partes.length - 1]
  if (parte === undefined || !parte.texto.endsWith('-')) {
    return
  }

  const comprimento = parte.texto.length
  parte.texto = parte.texto.slice(0, -1)
  parte.fim -= 1
  parte.w *= Math.max(comprimento - 1, 0) / comprimento
  linha.texto = linha.texto.slice(0, -1)
}

function faixaNaLinha(
  linha: LinhaPosicionada,
  inicio: number,
  fim: number,
): RectPercentual[] {
  const retangulos: RectPercentual[] = []

  for (const parte of linha.partes) {
    const inicioParte = Math.max(inicio, parte.inicio)
    const fimParte = Math.min(fim, parte.fim)
    if (inicioParte >= fimParte || parte.texto.length === 0) {
      continue
    }

    const fracaoInicio = (inicioParte - parte.inicio) / parte.texto.length
    const fracaoFim = (fimParte - parte.inicio) / parte.texto.length
    const esquerda = parte.x + parte.w * fracaoInicio
    const direita = parte.x + parte.w * fracaoFim
    retangulos.push({
      x: esquerda,
      y: parte.y,
      w: direita - esquerda,
      h: parte.h,
    })
  }

  return retangulos
}

function mesclarRetangulos(
  retangulos: readonly RectPercentual[],
  larguraPagina: number,
  alturaPagina: number,
): RectPercentual[] {
  const ordenados = [...retangulos].sort((a, b) => a.y - b.y || a.x - b.x)
  const mesclados: RectPercentual[] = []

  for (const retangulo of ordenados) {
    const anterior = mesclados[mesclados.length - 1]
    if (
      anterior !== undefined &&
      Math.abs(anterior.y - retangulo.y) < 1.5 &&
      retangulo.x <= anterior.x + anterior.w + 1
    ) {
      anterior.w = Math.max(
        anterior.x + anterior.w,
        retangulo.x + retangulo.w,
      ) - anterior.x
      anterior.h = Math.max(anterior.h, retangulo.h)
      continue
    }
    mesclados.push({ ...retangulo })
  }

  return mesclados.map((retangulo) => ({
    x: Math.max(0, (retangulo.x / larguraPagina) * 100),
    y: Math.max(0, (retangulo.y / alturaPagina) * 100),
    w: Math.min((retangulo.w / larguraPagina) * 100, 100),
    h: Math.min((retangulo.h / alturaPagina) * 100, 100),
  }))
}

function ignorarLinha(linha: LinhaPosicionada, alturaPagina: number): boolean {
  const texto = linha.texto.trim()
  if (texto === '' || /^\d{1,5}$/.test(texto)) {
    return true
  }

  const curta = texto.length <= 48
  const noLimiteDaPagina =
    linha.topo <= alturaPagina * 0.055 ||
    linha.base >= alturaPagina * 0.945
  return curta && noLimiteDaPagina && !/[.!?;:]$/.test(texto)
}

function obterSegmentos(texto: string): Array<{
  texto: string
  inicio: number
  fim: number
}> {
  const segmentador = new Intl.Segmenter('pt-BR', { granularity: 'sentence' })
  const segmentos: Array<{ texto: string; inicio: number; fim: number }> = []

  for (const { segment, index } of segmentador.segment(texto)) {
    const trecho = segment.trim()
    if (trecho === '') {
      continue
    }

    const anterior = segmentos[segmentos.length - 1]
    if (anterior !== undefined && terminaComAbreviacao(anterior.texto)) {
      anterior.texto = `${anterior.texto} ${trecho}`
      anterior.fim = index + segment.length
      continue
    }
    segmentos.push({ texto: trecho, inicio: index, fim: index + segment.length })
  }

  return segmentos
}

export function agruparItensEmTrechos(
  itens: readonly unknown[],
  viewport: PageViewport,
): TrechoPdf[] {
  const linhas = criarLinhas(itens, viewport).filter(
    (linha) => !ignorarLinha(linha, viewport.height),
  )

  for (let indice = 0; indice < linhas.length - 1; indice += 1) {
    const linha = linhas[indice]
    const proxima = linhas[indice + 1]
    if (
      linha !== undefined &&
      proxima !== undefined &&
      /[\p{L}]-$/u.test(linha.texto) &&
      /^\p{Ll}/u.test(proxima.texto.trim())
    ) {
      removerHifenDeQuebra(linha)
    }
  }

  let textoCompleto = ''
  for (const linha of linhas) {
    linha.inicioTexto = textoCompleto.length
    textoCompleto += `${linha.texto} `
  }
  textoCompleto = textoCompleto.trimEnd()

  if (textoCompleto === '') {
    return []
  }

  return obterSegmentos(textoCompleto).map((segmento) => {
    const retangulos: RectPercentual[] = []
    for (const linha of linhas) {
      const inicio = Math.max(segmento.inicio, linha.inicioTexto)
      const fim = Math.min(
        segmento.fim,
        linha.inicioTexto + linha.texto.length,
      )
      if (inicio < fim) {
        retangulos.push(
          ...faixaNaLinha(
            linha,
            inicio - linha.inicioTexto,
            fim - linha.inicioTexto,
          ),
        )
      }
    }

    return {
      textoLimpo: limparTexto(segmento.texto),
      rects: mesclarRetangulos(retangulos, viewport.width, viewport.height),
    }
  })
}

export function dividirEmFrases(texto: string): string[] {
  const limpo = limparTexto(texto)

  if (limpo === '') {
    return []
  }

  const segmentador = new Intl.Segmenter('pt-BR', { granularity: 'sentence' })
  const frases: string[] = []

  for (const { segment } of segmentador.segment(limpo)) {
    const trecho = segment.trim()

    if (trecho === '') {
      continue
    }

    const anterior = frases[frases.length - 1]

    if (anterior !== undefined && terminaComAbreviacao(anterior)) {
      frases[frases.length - 1] = `${anterior} ${trecho}`
    } else {
      frases.push(trecho)
    }
  }

  return frases
}
