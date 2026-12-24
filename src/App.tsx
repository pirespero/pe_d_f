import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import PdfPage from './components/PdfPage'
import { arquivoTemCabecalhoPdf, criarTarefaPdf } from './services/pdf'
import {
  obterAudioPersona,
  resetarSessaoPersona,
  sortearComentario,
  type ContextoFala,
  type GatilhoFala,
} from './services/persona'
import { type TrechoPdf } from './services/textProcessing'
import { type HumorPersona } from './services/falas'
import {
  atualizarVelocidadeAudio,
  obterAudioTts,
  pararAudioTts,
  precarregarAudioTts,
  tocarBlobAudio,
  workerTtsConfigurado,
} from './services/tts'

const TAMANHO_MAXIMO_MB = 50
const TAMANHO_MAXIMO_BYTES = TAMANHO_MAXIMO_MB * 1024 * 1024
const CHAVE_PREFERENCIAS = 'pe-d-f:preferencias'
const TEMPO_SESSAO_LONGA_MS = 35 * 60 * 1000
const TEMPO_DESISTENCIA_MS = 5 * 60 * 1000
const INTERVALO_PULOS_MS = 15 * 1000
const VELOCIDADES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const LIMITE_CARACTERES_BLOCO = 1100

type EstadoLeitura = 'parado' | 'lendo' | 'pausado' | 'comentando'
type Velocidade = (typeof VELOCIDADES)[number]

interface FraseNoBloco {
  indice: number
  fim: number
}

interface BlocoLeitura {
  inicio: number
  fim: number
  texto: string
  frases: FraseNoBloco[]
}

interface Preferencias {
  velocidade: Velocidade
  humor: HumorPersona
  vozLeitura: string
  vozPersona: string
}

interface Progresso {
  pagina: number
  indiceTrecho: number
  visitadoEm: number
}

const PREFERENCIAS_PADRAO: Preferencias = {
  velocidade: 1,
  humor: 'acida',
  vozLeitura: '',
  vozPersona: '',
}

const NOMES_VOZ_MASCULINA =
  /antonio|daniel|thiago|f[aá]bio|ricardo|rafael|luciano|paulo/i

function carregarPreferencias(): {
  preferencias: Preferencias
  erro: string
} {
  try {
    const salvo = localStorage.getItem(CHAVE_PREFERENCIAS)
    if (salvo === null) {
      return { preferencias: PREFERENCIAS_PADRAO, erro: '' }
    }

    const dados: unknown = JSON.parse(salvo)
    if (typeof dados !== 'object' || dados === null) {
      return { preferencias: PREFERENCIAS_PADRAO, erro: '' }
    }

    const objeto = dados as Partial<Preferencias>
    const velocidade = VELOCIDADES.find(
      (opcao) => opcao === objeto.velocidade,
    )
    const humorValido: readonly HumorPersona[] = [
      'mudo',
      'leve',
      'acida',
      'semFiltro',
    ]

    return {
      preferencias: {
        velocidade: velocidade ?? PREFERENCIAS_PADRAO.velocidade,
        humor: humorValido.includes(objeto.humor ?? 'mudo')
          ? (objeto.humor ?? PREFERENCIAS_PADRAO.humor)
          : PREFERENCIAS_PADRAO.humor,
        vozLeitura:
          typeof objeto.vozLeitura === 'string' ? objeto.vozLeitura : '',
        vozPersona:
          typeof objeto.vozPersona === 'string' ? objeto.vozPersona : '',
      },
      erro: '',
    }
  } catch (erro) {
    console.error('Não foi possível carregar as preferências locais:', erro)
    return {
      preferencias: PREFERENCIAS_PADRAO,
      erro: 'Não foi possível ler as preferências salvas neste navegador.',
    }
  }
}

function chaveDoProgresso(nome: string, tamanho: number, paginas: number): string {
  return `pe-d-f:progresso:${encodeURIComponent(nome)}:${tamanho}:${paginas}`
}

function separarTextoParaFala(texto: string, limite = 180): string[] {
  const palavras = texto.split(/\s+/).filter(Boolean)
  const partes: string[] = []
  let parteAtual = ''

  for (const palavra of palavras) {
    const candidata = parteAtual === '' ? palavra : `${parteAtual} ${palavra}`
    if (candidata.length > limite && parteAtual !== '') {
      partes.push(parteAtual)
      parteAtual = palavra
    } else {
      parteAtual = candidata
    }
  }
  if (parteAtual !== '') {
    partes.push(parteAtual)
  }
  return partes.length > 0 ? partes : [texto]
}

function criarBlocoLeitura(
  trechos: readonly TrechoPdf[],
  inicio: number,
): BlocoLeitura | null {
  const frases: FraseNoBloco[] = []
  let texto = ''
  let indice = inicio

  while (indice < trechos.length) {
    const trecho = trechos[indice]
    if (trecho === undefined) {
      break
    }

    const separador = texto === '' ? '' : ' '
    if (
      texto !== '' &&
      texto.length + separador.length + trecho.textoLimpo.length >
        LIMITE_CARACTERES_BLOCO
    ) {
      break
    }

    texto += `${separador}${trecho.textoLimpo}`
    frases.push({
      indice,
      fim: texto.length,
    })
    indice += 1
  }

  return frases.length === 0
    ? null
    : { inicio, fim: indice, texto, frases }
}

function indiceDoBlocoEmFracao(bloco: BlocoLeitura, fracao: number): number {
  const posicao = Math.min(
    Math.floor(Math.max(fracao, 0) * bloco.texto.length),
    Math.max(bloco.texto.length - 1, 0),
  )
  return (
    bloco.frases.find((frase) => posicao < frase.fim)?.indice ??
    bloco.frases[bloco.frases.length - 1]?.indice ??
    bloco.inicio
  )
}

function App() {
  const [preferenciasIniciais] = useState(carregarPreferencias)
  const [nomeDoArquivo, setNomeDoArquivo] = useState('')
  const [documento, setDocumento] = useState<PDFDocumentProxy | null>(null)
  const [totalPaginas, setTotalPaginas] = useState(0)
  const [paginaAtual, setPaginaAtual] = useState(1)
  const [trechos, setTrechos] = useState<TrechoPdf[]>([])
  const [indiceAtual, setIndiceAtual] = useState(0)
  const [estadoLeitura, setEstadoLeitura] = useState<EstadoLeitura>('parado')
  const [velocidade, setVelocidade] = useState<Velocidade>(
    preferenciasIniciais.preferencias.velocidade,
  )
  const [humor, setHumor] = useState<HumorPersona>(
    preferenciasIniciais.preferencias.humor,
  )
  const [vozLeitura, setVozLeitura] = useState(
    preferenciasIniciais.preferencias.vozLeitura,
  )
  const [vozPersona, setVozPersona] = useState(
    preferenciasIniciais.preferencias.vozPersona,
  )
  const [vozes, setVozes] = useState<SpeechSynthesisVoice[]>([])
  const [comentario, setComentario] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [temTextoSelecionavel, setTemTextoSelecionavel] = useState<
    boolean | null
  >(null)
  const [avisoLocal, setAvisoLocal] = useState(preferenciasIniciais.erro)
  const [avisoFallbackTts, setAvisoFallbackTts] = useState(
    !workerTtsConfigurado(),
  )

  const tarefaPdfRef = useRef<PDFDocumentLoadingTask | null>(null)
  const selecaoArquivoRef = useRef(0)
  const documentoRef = useRef<PDFDocumentProxy | null>(null)
  const totalPaginasRef = useRef(0)
  const paginaAtualRef = useRef(1)
  const trechosRef = useRef<TrechoPdf[]>([])
  const indiceAtualRef = useRef(0)
  const chaveProgressoRef = useRef('')
  const estadoLeituraRef = useRef<EstadoLeitura>('parado')
  const velocidadeRef = useRef(velocidade)
  const humorRef = useRef(humor)
  const vozLeituraRef = useRef(vozLeitura)
  const vozPersonaRef = useRef(vozPersona)
  const vozesRef = useRef<SpeechSynthesisVoice[]>([])
  const tokenUtteranceRef = useRef(0)
  const controladorTtsRef = useRef<AbortController | null>(null)
  const cancelarReproducaoRef = useRef<(() => void) | null>(null)
  const fallbackTtsRef = useRef(false)
  const temporizadorComentarioRef = useRef<number | null>(null)
  const temporizadorSessaoRef = useRef<number | null>(null)
  const inicioLeituraRef = useRef<number | null>(null)
  const inicioContinuidadeRef = useRef<number | null>(null)
  const sessaoLongaDisparadaRef = useRef(false)
  const madrugadaVerificadaRef = useRef(false)
  const paginaRestauradaRef = useRef<number | null>(null)
  const indiceRestauradoRef = useRef(0)
  const lerAposCarregarPaginaRef = useRef(false)
  const gatilhoAposCarregarRef = useRef<{
    gatilho: GatilhoFala
    contexto: ContextoFala
  } | null>(null)
  const ultimaPaginaAnteriorRef = useRef(false)
  const pulosRecentesRef = useRef<number[]>([])
  const repeticoesRef = useRef<{ indice: number; vezes: number } | null>(null)
  const retornoComentarioRef = useRef<EstadoLeitura>('parado')
  const retomarAposComentarioRef = useRef(false)
  const funcaoFalarTrechoRef = useRef<
    (indice: number, parte?: number, usarFallback?: boolean) => void
  >(() => undefined)
  const funcaoIniciarLeituraRef = useRef<(indice: number) => void>(
    () => undefined,
  )
  const funcaoDispararPersonaRef = useRef<
    (
      gatilho: GatilhoFala,
      contexto?: ContextoFala,
      retomar?: boolean,
    ) => boolean
  >(() => false)

  const atualizarEstado = useCallback((proximo: EstadoLeitura) => {
    estadoLeituraRef.current = proximo
    setEstadoLeitura(proximo)
  }, [])

  const atualizarIndice = useCallback((indice: number) => {
    indiceAtualRef.current = indice
    setIndiceAtual(indice)
  }, [])

  const invalidarFalaAtual = useCallback(() => {
    tokenUtteranceRef.current += 1
    controladorTtsRef.current?.abort()
    controladorTtsRef.current = null
    cancelarReproducaoRef.current?.()
    cancelarReproducaoRef.current = null
    pararAudioTts()
    if (temporizadorComentarioRef.current !== null) {
      window.clearTimeout(temporizadorComentarioRef.current)
      temporizadorComentarioRef.current = null
    }
    window.speechSynthesis?.cancel()
  }, [])

  const salvarProgresso = useCallback((pagina: number, indice: number) => {
    const chave = chaveProgressoRef.current
    if (chave === '') {
      return
    }
    try {
      const progresso: Progresso = {
        pagina,
        indiceTrecho: indice,
        visitadoEm: Date.now(),
      }
      localStorage.setItem(chave, JSON.stringify(progresso))
      setAvisoLocal('')
    } catch (erroLocal) {
      console.error('Não foi possível salvar o progresso local:', erroLocal)
      setAvisoLocal('Não foi possível salvar o progresso neste navegador.')
    }
  }, [])

  function obterVoz(uri: string): SpeechSynthesisVoice | undefined {
    return vozesRef.current.find((voz) => voz.voiceURI === uri)
  }

  function salvarPreferenciasAtuais(): void {
    try {
      const preferencias: Preferencias = {
        velocidade: velocidadeRef.current,
        humor: humorRef.current,
        vozLeitura: vozLeituraRef.current,
        vozPersona: vozPersonaRef.current,
      }
      localStorage.setItem(CHAVE_PREFERENCIAS, JSON.stringify(preferencias))
      setAvisoLocal('')
    } catch (erroLocal) {
      console.error('Não foi possível salvar as preferências locais:', erroLocal)
      setAvisoLocal('Não foi possível salvar as preferências neste navegador.')
    }
  }

  function dispararPersona(
    gatilho: GatilhoFala,
    contexto: ContextoFala = {},
    retomar = estadoLeituraRef.current === 'lendo',
  ): boolean {
    if (
      humorRef.current === 'mudo' ||
      estadoLeituraRef.current === 'comentando' ||
      (!workerTtsConfigurado() && !('speechSynthesis' in window))
    ) {
      return false
    }

    const fala = sortearComentario(gatilho, humorRef.current, contexto)
    if (fala === null) {
      return false
    }

    retornoComentarioRef.current =
      estadoLeituraRef.current === 'lendo'
        ? 'lendo'
        : estadoLeituraRef.current
    retomarAposComentarioRef.current = retomar
    invalidarFalaAtual()
    atualizarEstado('comentando')
    setComentario(fala)

    const token = ++tokenUtteranceRef.current
    const aoTerminar = () => {
      if (token !== tokenUtteranceRef.current) {
        return
      }
      temporizadorComentarioRef.current = window.setTimeout(() => {
        if (token !== tokenUtteranceRef.current) {
          return
        }
        temporizadorComentarioRef.current = null
        setComentario('')
        const retomarLeitura = retomarAposComentarioRef.current
        const estadoAnterior = retornoComentarioRef.current
        atualizarEstado(retomarLeitura ? 'lendo' : estadoAnterior)
        if (retomarLeitura) {
          funcaoFalarTrechoRef.current(indiceAtualRef.current)
        }
      }, 350)
    }
    const falarComWebSpeech = () => {
      if (token !== tokenUtteranceRef.current) {
        return
      }
      if (!('speechSynthesis' in window)) {
        setComentario('')
        setErro('A fala da persona não pôde ser reproduzida.')
        const retomarLeitura = retomarAposComentarioRef.current
        atualizarEstado(retomarLeitura ? 'lendo' : retornoComentarioRef.current)
        if (retomarLeitura) {
          funcaoFalarTrechoRef.current(indiceAtualRef.current)
        }
        return
      }
      const utterance = new SpeechSynthesisUtterance(fala)
      const voz =
        obterVoz(vozPersonaRef.current) ?? obterVoz(vozLeituraRef.current)
      if (voz !== undefined) {
        utterance.voice = voz
        utterance.lang = voz.lang
      } else {
        utterance.lang = 'pt-BR'
      }
      utterance.pitch = 1
      utterance.rate = 1
      utterance.onend = aoTerminar
      utterance.onerror = (evento) => {
        if (token !== tokenUtteranceRef.current) {
          return
        }
        console.error('Erro ao reproduzir a fala da persona:', evento.error)
        setComentario('')
        setErro('A fala da persona não pôde ser reproduzida.')
        const retomarLeitura = retomarAposComentarioRef.current
        atualizarEstado(
          retomarLeitura ? 'lendo' : retornoComentarioRef.current,
        )
        if (retomarLeitura) {
          funcaoFalarTrechoRef.current(indiceAtualRef.current)
        }
      }
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utterance)
    }
    if (workerTtsConfigurado()) {
      const controlador = new AbortController()
      controladorTtsRef.current = controlador
      void obterAudioPersona(fala, controlador.signal)
        .then(({ blob }) => {
          if (token !== tokenUtteranceRef.current) {
            return
          }
          controladorTtsRef.current = null
          return new Promise<void>((resolve, reject) => {
            let concluido = false
            const finalizar = () => {
              if (!concluido) {
                concluido = true
                cancelarReproducaoRef.current = null
                resolve()
              }
            }
            cancelarReproducaoRef.current = finalizar
            void tocarBlobAudio({
              blob,
              velocidade: 1,
              onInicio: () => {
                if (token !== tokenUtteranceRef.current) {
                  return
                }
                fallbackTtsRef.current = false
                setAvisoFallbackTts(false)
              },
              onFim: () => {
                finalizar()
                aoTerminar()
              },
              onErro: (erroAudio) => {
                if (!concluido) {
                  concluido = true
                  cancelarReproducaoRef.current = null
                  reject(erroAudio)
                }
              },
            })
          })
        })
        .catch((erroAudio: unknown) => {
          if (token !== tokenUtteranceRef.current) {
            return
          }
          controladorTtsRef.current = null
          if (erroAudio instanceof Error && erroAudio.name === 'AbortError') {
            return
          }
          fallbackTtsRef.current = true
          setAvisoFallbackTts(true)
          falarComWebSpeech()
        })
    } else {
      falarComWebSpeech()
    }
    return true
  }

  useEffect(() => {
    funcaoDispararPersonaRef.current = dispararPersona
  })

  function agendarAlertaSessaoLonga(): void {
    if (temporizadorSessaoRef.current !== null) {
      window.clearTimeout(temporizadorSessaoRef.current)
      temporizadorSessaoRef.current = null
    }
    if (inicioContinuidadeRef.current === null || sessaoLongaDisparadaRef.current) {
      return
    }

    const decorrido = Date.now() - inicioContinuidadeRef.current
    temporizadorSessaoRef.current = window.setTimeout(() => {
      sessaoLongaDisparadaRef.current = true
      funcaoDispararPersonaRef.current('sessaoLonga', {}, true)
    }, Math.max(TEMPO_SESSAO_LONGA_MS - decorrido, 0))
  }

  function avancarAposTrecho(indice: number): void {
    const proximo = indice + 1
    if (proximo < trechosRef.current.length) {
      atualizarIndice(proximo)
      funcaoFalarTrechoRef.current(proximo)
    } else if (paginaAtualRef.current < totalPaginasRef.current) {
      salvarProgresso(paginaAtualRef.current, indice)
      paginaRestauradaRef.current = paginaAtualRef.current + 1
      indiceRestauradoRef.current = 0
      lerAposCarregarPaginaRef.current = true
      ultimaPaginaAnteriorRef.current = false
      paginaAtualRef.current += 1
      setPaginaAtual(paginaAtualRef.current)
      trechosRef.current = []
      setTrechos([])
      setTemTextoSelecionavel(null)
    } else {
      salvarProgresso(paginaAtualRef.current, indice)
      atualizarEstado('parado')
      inicioContinuidadeRef.current = null
      inicioLeituraRef.current = null
      if (temporizadorSessaoRef.current !== null) {
        window.clearTimeout(temporizadorSessaoRef.current)
        temporizadorSessaoRef.current = null
      }
      setMensagem('Leitura concluída.')
    }
  }

  function iniciarBlocoTts(indice: number): void {
    const bloco = criarBlocoLeitura(trechosRef.current, indice)
    if (bloco === null) {
      atualizarEstado('pausado')
      return
    }
    const token = ++tokenUtteranceRef.current
    const controlador = new AbortController()
    controladorTtsRef.current = controlador
    let progressoAtual = 0

    void obterAudioTts(bloco.texto, 'leitura', controlador.signal)
      .then(({ blob }) => {
        if (token !== tokenUtteranceRef.current) {
          return
        }
        controladorTtsRef.current = null
        const proximoBloco =
          bloco.fim < trechosRef.current.length
            ? criarBlocoLeitura(trechosRef.current, bloco.fim)
            : null
        if (proximoBloco !== null) {
          precarregarAudioTts(proximoBloco.texto, 'leitura')
        }
        return new Promise<void>((resolve, reject) => {
          let concluido = false
          const finalizar = () => {
            if (!concluido) {
              concluido = true
              cancelarReproducaoRef.current = null
              resolve()
            }
          }
          cancelarReproducaoRef.current = finalizar
          void tocarBlobAudio({
            blob,
            velocidade: velocidadeRef.current,
            onInicio: () => {
              if (token !== tokenUtteranceRef.current) {
                return
              }
              fallbackTtsRef.current = false
              setAvisoFallbackTts(false)
            },
            onProgresso: (fracao) => {
              if (token !== tokenUtteranceRef.current) {
                return
              }
              progressoAtual = fracao
              const novoIndice = indiceDoBlocoEmFracao(bloco, fracao)
              if (novoIndice !== indiceAtualRef.current) {
                atualizarIndice(novoIndice)
                salvarProgresso(paginaAtualRef.current, novoIndice)
              }
            },
            onFim: finalizar,
            onErro: (erroAudio) => {
              if (!concluido) {
                concluido = true
                cancelarReproducaoRef.current = null
                reject(erroAudio)
              }
            },
          })
        })
      })
      .then(() => {
        if (token !== tokenUtteranceRef.current) {
          return
        }
        const ultimoIndice = bloco.fim - 1
        atualizarIndice(ultimoIndice)
        salvarProgresso(paginaAtualRef.current, ultimoIndice)
        avancarAposTrecho(ultimoIndice)
      })
      .catch((erroAudio: unknown) => {
        controladorTtsRef.current = null
        if (token !== tokenUtteranceRef.current) {
          return
        }
        if (erroAudio instanceof Error && erroAudio.name === 'AbortError') {
          return
        }
        const statusHttp =
          erroAudio instanceof Error &&
          'status' in erroAudio &&
          typeof erroAudio.status === 'number'
            ? erroAudio.status
            : 'indisponível'
        const mensagemErro =
          erroAudio instanceof Error ? erroAudio.message : String(erroAudio)
        console.warn(
          'O áudio TTS falhou; continuando com a voz do navegador.',
          { statusHttp, mensagem: mensagemErro },
        )
        fallbackTtsRef.current = true
        setAvisoFallbackTts(true)
        const indiceFallback = indiceDoBlocoEmFracao(bloco, progressoAtual)
        atualizarIndice(indiceFallback)
        funcaoFalarTrechoRef.current(indiceFallback, 0, true)
      })
  }

  function iniciarFalaDoTrecho(
    indice: number,
    parte = 0,
    usarFallback = false,
  ): void {
    const trecho = trechosRef.current[indice]
    if (trecho === undefined) {
      atualizarEstado('pausado')
      return
    }
    if (!usarFallback && workerTtsConfigurado()) {
      iniciarBlocoTts(indice)
      return
    }
    fallbackTtsRef.current = true
    setAvisoFallbackTts(true)
    if (!('speechSynthesis' in window)) {
      atualizarEstado('pausado')
      setErro('Este navegador não oferece suporte à leitura em voz alta.')
      return
    }
    const partes = separarTextoParaFala(trecho.textoLimpo)
    const texto = partes[parte]
    if (texto === undefined) {
      return
    }

    const utterance = new SpeechSynthesisUtterance(texto)
    const voz = obterVoz(vozLeituraRef.current)
    if (voz !== undefined) {
      utterance.voice = voz
      utterance.lang = voz.lang
    } else {
      utterance.lang = 'pt-BR'
    }
    utterance.rate = velocidadeRef.current
    utterance.pitch = 1
    const token = ++tokenUtteranceRef.current

    utterance.onstart = () => {
      if (token !== tokenUtteranceRef.current) {
        return
      }
      atualizarIndice(indice)
      salvarProgresso(paginaAtualRef.current, indice)
    }
    utterance.onend = () => {
      if (token !== tokenUtteranceRef.current) {
        return
      }
      if (parte + 1 < partes.length) {
        funcaoFalarTrechoRef.current(indice, parte + 1, true)
      } else {
        avancarAposTrecho(indice)
      }
    }
    utterance.onerror = (evento) => {
      if (token !== tokenUtteranceRef.current) {
        return
      }
      console.error('Erro na leitura em voz alta:', evento.error)
      invalidarFalaAtual()
      atualizarEstado('pausado')
      setErro('A leitura em voz alta foi interrompida pelo navegador.')
    }

    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  }

  useEffect(() => {
    funcaoFalarTrechoRef.current = iniciarFalaDoTrecho
  })

  function iniciarLeitura(indice: number): void {
    if (documentoRef.current === null || trechosRef.current.length === 0) {
      setMensagem('Abra um PDF com texto selecionável para iniciar a leitura.')
      return
    }
    if (!workerTtsConfigurado() && !('speechSynthesis' in window)) {
      setErro('Este navegador não oferece suporte à leitura em voz alta.')
      return
    }

    const indiceSeguro = Math.max(
      0,
      Math.min(indice, trechosRef.current.length - 1),
    )
    invalidarFalaAtual()
    atualizarIndice(indiceSeguro)
    atualizarEstado('lendo')
    setComentario('')
    setErro('')
    setMensagem('')
    inicioLeituraRef.current ??= Date.now()
    inicioContinuidadeRef.current ??= Date.now()
    agendarAlertaSessaoLonga()

    if (!madrugadaVerificadaRef.current) {
      madrugadaVerificadaRef.current = true
      const hora = new Date().getHours()
      if (hora >= 0 && hora < 5) {
        if (dispararPersona('madrugada', {}, true)) {
          return
        }
      }
    }
    funcaoFalarTrechoRef.current(indiceSeguro)
  }

  useEffect(() => {
    funcaoIniciarLeituraRef.current = iniciarLeitura
  })

  const aoCarregarPagina = useCallback(
    (numero: number, encontrados: TrechoPdf[]) => {
      if (numero !== paginaAtualRef.current) {
        return
      }
      trechosRef.current = encontrados
      setTrechos(encontrados)
      setTemTextoSelecionavel(encontrados.length > 0)

      let indice = 0
      if (paginaRestauradaRef.current === numero) {
        indice =
          indiceRestauradoRef.current < 0
            ? Math.max(encontrados.length - 1, 0)
            : Math.min(indiceRestauradoRef.current, Math.max(encontrados.length - 1, 0))
        paginaRestauradaRef.current = null
      } else {
        indice = Math.min(indiceAtualRef.current, Math.max(encontrados.length - 1, 0))
      }
      atualizarIndice(indice)

      if (lerAposCarregarPaginaRef.current && encontrados.length > 0) {
        lerAposCarregarPaginaRef.current = false
        const gatilhoPendente = gatilhoAposCarregarRef.current
        gatilhoAposCarregarRef.current = null
        if (
          gatilhoPendente !== null &&
          funcaoDispararPersonaRef.current(
            gatilhoPendente.gatilho,
            gatilhoPendente.contexto,
            true,
          )
        ) {
          return
        }
        window.setTimeout(() => funcaoIniciarLeituraRef.current(indice), 0)
      } else if (encontrados.length === 0) {
        lerAposCarregarPaginaRef.current = false
        gatilhoAposCarregarRef.current = null
      }
    },
    [atualizarIndice],
  )

  const aoFalharPagina = useCallback((texto: string) => {
    setErro(texto)
  }, [])

  function alterarPagina(numero: number, lerAutomaticamente = false): void {
    if (numero < 1 || numero > totalPaginasRef.current) {
      return
    }
    invalidarFalaAtual()
    if (estadoLeituraRef.current === 'comentando') {
      setComentario('')
      atualizarEstado(
        retornoComentarioRef.current === 'lendo'
          ? 'pausado'
          : retornoComentarioRef.current,
      )
    }
    if (estadoLeituraRef.current === 'lendo') {
      atualizarEstado('pausado')
      inicioContinuidadeRef.current = null
      if (temporizadorSessaoRef.current !== null) {
        window.clearTimeout(temporizadorSessaoRef.current)
        temporizadorSessaoRef.current = null
      }
    }
    paginaAtualRef.current = numero
    setPaginaAtual(numero)
    trechosRef.current = []
    setTrechos([])
    setTemTextoSelecionavel(null)
    indiceAtualRef.current = 0
    setIndiceAtual(0)
    paginaRestauradaRef.current = numero
    indiceRestauradoRef.current = ultimaPaginaAnteriorRef.current ? -1 : 0
    ultimaPaginaAnteriorRef.current = false
    lerAposCarregarPaginaRef.current = lerAutomaticamente
    salvarProgresso(numero, 0)
  }

  function registrarPulo(): boolean {
    const agora = Date.now()
    pulosRecentesRef.current = pulosRecentesRef.current.filter(
      (momento) => agora - momento <= INTERVALO_PULOS_MS,
    )
    pulosRecentesRef.current.push(agora)
    if (pulosRecentesRef.current.length < 3) {
      return false
    }
    pulosRecentesRef.current = []
    return true
  }

  function registrarRepeticao(indice: number): boolean {
    if (repeticoesRef.current?.indice === indice) {
      repeticoesRef.current.vezes += 1
    } else {
      repeticoesRef.current = { indice, vezes: 1 }
    }
    if (repeticoesRef.current.vezes < 3) {
      return false
    }
    repeticoesRef.current.vezes = 0
    return true
  }

  function selecionarTrecho(indice: number): void {
    const pulou = indice !== indiceAtualRef.current
    const gatilho = pulou && registrarPulo()
    const repetiu =
      indice === indiceAtualRef.current && registrarRepeticao(indice)
    iniciarLeitura(indice)
    if (repetiu) {
      dispararPersona('pausaRepetida', {}, true)
    } else if (gatilho) {
      dispararPersona('pulouBloco', {}, true)
    }
  }

  function pausarLeitura(): void {
    if (estadoLeituraRef.current !== 'lendo') {
      return
    }
    const duracao = inicioLeituraRef.current
      ? Date.now() - inicioLeituraRef.current
      : Number.POSITIVE_INFINITY
    const repetiu = registrarRepeticao(indiceAtualRef.current)
    invalidarFalaAtual()
    atualizarEstado('pausado')
    inicioContinuidadeRef.current = null
    if (temporizadorSessaoRef.current !== null) {
      window.clearTimeout(temporizadorSessaoRef.current)
      temporizadorSessaoRef.current = null
    }
    salvarProgresso(paginaAtualRef.current, indiceAtualRef.current)
    if (repetiu && dispararPersona('pausaRepetida', {}, false)) {
      return
    }
    if (duracao < TEMPO_DESISTENCIA_MS) {
      dispararPersona('desistenciaRapida', {}, false)
    }
  }

  function mudarTrecho(direcao: -1 | 1): void {
    if (documentoRef.current === null) {
      return
    }

    const destino = indiceAtualRef.current + direcao
    if (destino >= 0 && destino < trechosRef.current.length) {
      const pulou = direcao > 0 && registrarPulo()
      if (direcao < 0 && registrarRepeticao(destino)) {
        iniciarLeitura(destino)
        dispararPersona('pausaRepetida', {}, true)
        return
      }
      iniciarLeitura(destino)
      if (pulou) {
        dispararPersona('pulouBloco', {}, true)
      }
      return
    }

    if (direcao > 0 && paginaAtualRef.current < totalPaginasRef.current) {
      const pulou = registrarPulo()
      alterarPagina(paginaAtualRef.current + 1, true)
      if (pulou) {
        gatilhoAposCarregarRef.current = {
          gatilho: 'pulouBloco',
          contexto: {},
        }
      }
    } else if (direcao < 0 && paginaAtualRef.current > 1) {
      const repetiu = registrarRepeticao(0)
      ultimaPaginaAnteriorRef.current = true
      alterarPagina(paginaAtualRef.current - 1, true)
      if (repetiu) {
        gatilhoAposCarregarRef.current = {
          gatilho: 'pausaRepetida',
          contexto: {},
        }
      }
    }
  }

  async function aoEscolherArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0]
    evento.target.value = ''
    if (!arquivo) {
      return
    }

    const selecaoAtual = ++selecaoArquivoRef.current
    setCarregando(false)
    setErro('')
    setMensagem('')
    setNomeDoArquivo('')
    setComentario('')
    setDocumento(null)
    setTrechos([])
    trechosRef.current = []
    documentoRef.current = null
    invalidarFalaAtual()
    atualizarEstado('parado')
    resetarSessaoPersona()
    inicioLeituraRef.current = null
    inicioContinuidadeRef.current = null
    sessaoLongaDisparadaRef.current = false
    madrugadaVerificadaRef.current = false
    gatilhoAposCarregarRef.current = null
    if (temporizadorSessaoRef.current !== null) {
      window.clearTimeout(temporizadorSessaoRef.current)
      temporizadorSessaoRef.current = null
    }
    if (tarefaPdfRef.current !== null) {
      const tarefaAnterior = tarefaPdfRef.current
      tarefaPdfRef.current = null
      void tarefaAnterior.destroy().catch((erroDeLimpeza: unknown) => {
        console.error('Erro ao liberar o PDF anterior:', erroDeLimpeza)
      })
    }

    if (
      arquivo.type !== 'application/pdf' &&
      !arquivo.name.toLowerCase().endsWith('.pdf')
    ) {
      setErro('O arquivo escolhido não é um PDF. Escolha um arquivo .pdf.')
      return
    }
    if (arquivo.size > TAMANHO_MAXIMO_BYTES) {
      setErro(
        `O arquivo é grande demais. O tamanho máximo é ${TAMANHO_MAXIMO_MB} MB.`,
      )
      return
    }

    setCarregando(true)
    try {
      if (!(await arquivoTemCabecalhoPdf(arquivo))) {
        setErro('O conteúdo deste arquivo não parece ser um PDF válido.')
        return
      }
      if (selecaoAtual !== selecaoArquivoRef.current) {
        return
      }

      const tarefa = await criarTarefaPdf(arquivo)
      if (selecaoAtual !== selecaoArquivoRef.current) {
        await tarefa.destroy()
        return
      }
      tarefaPdfRef.current = tarefa
      const carregado = await tarefa.promise
      if (selecaoAtual !== selecaoArquivoRef.current) {
        if (tarefaPdfRef.current === tarefa) {
          tarefaPdfRef.current = null
        }
        await tarefa.destroy()
        return
      }
      documentoRef.current = carregado
      totalPaginasRef.current = carregado.numPages
      setDocumento(carregado)
      setTotalPaginas(carregado.numPages)
      setNomeDoArquivo(arquivo.name)
      setTemTextoSelecionavel(null)

      const chave = chaveDoProgresso(
        arquivo.name,
        arquivo.size,
        carregado.numPages,
      )
      chaveProgressoRef.current = chave
      let progresso: Progresso | null = null
      try {
        const salvo = localStorage.getItem(chave)
        if (salvo !== null) {
          const decodificado: unknown = JSON.parse(salvo)
          if (
            typeof decodificado === 'object' &&
            decodificado !== null &&
            'pagina' in decodificado &&
            'indiceTrecho' in decodificado &&
            'visitadoEm' in decodificado &&
            typeof decodificado.pagina === 'number' &&
            typeof decodificado.indiceTrecho === 'number' &&
            typeof decodificado.visitadoEm === 'number'
          ) {
            progresso = {
              pagina: decodificado.pagina,
              indiceTrecho: decodificado.indiceTrecho,
              visitadoEm: decodificado.visitadoEm,
            }
          }
        }
      } catch (erroLocal) {
        console.error('Não foi possível carregar o progresso local:', erroLocal)
        setAvisoLocal('Não foi possível ler o progresso salvo neste navegador.')
      }

      const pagina = Math.max(
        1,
        Math.min(progresso?.pagina ?? 1, carregado.numPages),
      )
      const indice = Math.max(progresso?.indiceTrecho ?? 0, 0)
      paginaAtualRef.current = pagina
      setPaginaAtual(pagina)
      indiceAtualRef.current = indice
      setIndiceAtual(indice)
      paginaRestauradaRef.current = pagina
      indiceRestauradoRef.current = indice
      lerAposCarregarPaginaRef.current = false

      if (progresso !== null) {
        setMensagem(
          `Progresso restaurado na página ${pagina}. Use Reproduzir para continuar.`,
        )
        const dias = Math.floor(
          (Date.now() - progresso.visitadoEm) / (24 * 60 * 60 * 1000),
        )
        if (dias >= 2) {
          dispararPersona('retomadaAtrasada', { dias }, false)
        }
      }
      if (carregado.numPages > 200) {
        dispararPersona('livroGrande', { paginas: carregado.numPages }, false)
      }
    } catch (erroDeLeitura) {
      if (selecaoAtual !== selecaoArquivoRef.current) {
        return
      }
      console.error('Erro ao abrir o PDF:', erroDeLeitura)
      setErro(
        'Não foi possível abrir este PDF. Ele pode estar corrompido, protegido por senha ou usar um formato não suportado.',
      )
      if (tarefaPdfRef.current !== null) {
        await tarefaPdfRef.current.destroy()
        tarefaPdfRef.current = null
      }
    } finally {
      if (selecaoAtual === selecaoArquivoRef.current) {
        setCarregando(false)
      }
    }
  }

  function alterarVelocidade(valor: string): void {
    const selecionada = VELOCIDADES.find(
      (opcao) => opcao === Number(valor),
    )
    if (selecionada === undefined) {
      return
    }
    setVelocidade(selecionada)
    velocidadeRef.current = selecionada
    if (estadoLeituraRef.current !== 'comentando') {
      atualizarVelocidadeAudio(selecionada)
    }
    salvarPreferenciasAtuais()

    const estavaLendo = estadoLeituraRef.current === 'lendo'
    if (estavaLendo && fallbackTtsRef.current) {
      invalidarFalaAtual()
    }
    if (
      selecionada >= 1.75 &&
      (!estavaLendo || fallbackTtsRef.current)
    ) {
      if (
        dispararPersona(
          'velocidadeAlta',
          { velocidade: selecionada },
          estavaLendo,
        )
      ) {
        return
      }
    }
    if (estavaLendo && fallbackTtsRef.current) {
      iniciarLeitura(indiceAtualRef.current)
    }
  }

  function alterarHumor(valor: string): void {
    const humores: readonly HumorPersona[] = [
      'mudo',
      'leve',
      'acida',
      'semFiltro',
    ]
    const novoHumor = humores.find((opcao) => opcao === valor)
    if (novoHumor === undefined) {
      return
    }
    setHumor(novoHumor)
    humorRef.current = novoHumor
    salvarPreferenciasAtuais()
    if (novoHumor === 'mudo' && estadoLeituraRef.current === 'comentando') {
      const retomar = retomarAposComentarioRef.current
      const estadoAnterior = retornoComentarioRef.current
      invalidarFalaAtual()
      setComentario('')
      atualizarEstado(retomar ? 'lendo' : estadoAnterior)
      if (retomar) {
        funcaoFalarTrechoRef.current(indiceAtualRef.current)
      }
    }
  }

  useEffect(() => {
    if (!('speechSynthesis' in window)) {
      return
    }

    function atualizarListaDeVozes(): void {
      const todas = window.speechSynthesis.getVoices()
      const brasileiras = todas.filter((voz) =>
        voz.lang.toLowerCase().startsWith('pt-br'),
      )
      const portuguesas =
        brasileiras.length > 0
          ? brasileiras
          : todas.filter((voz) => voz.lang.toLowerCase().startsWith('pt'))
      vozesRef.current = portuguesas
      setVozes(portuguesas)

      const vozPadrao =
        portuguesas.find((voz) =>
          NOMES_VOZ_MASCULINA.test(voz.name),
        ) ??
        portuguesas.find((voz) => voz.lang.toLowerCase().startsWith('pt-br')) ??
        portuguesas[0]

      if (
        vozPadrao !== undefined &&
        !portuguesas.some(
          (voz) => voz.voiceURI === vozLeituraRef.current,
        )
      ) {
        setVozLeitura(vozPadrao.voiceURI)
        vozLeituraRef.current = vozPadrao.voiceURI
      }
      if (
        vozPadrao !== undefined &&
        !portuguesas.some(
          (voz) => voz.voiceURI === vozPersonaRef.current,
        )
      ) {
        setVozPersona(vozPadrao.voiceURI)
        vozPersonaRef.current = vozPadrao.voiceURI
      }
      if (vozPadrao !== undefined) {
        salvarPreferenciasAtuais()
      }
    }

    const timerId = window.setTimeout(atualizarListaDeVozes, 0)
    window.speechSynthesis.addEventListener(
      'voiceschanged',
      atualizarListaDeVozes,
    )
    return () => {
      window.clearTimeout(timerId)
      window.speechSynthesis.removeEventListener(
        'voiceschanged',
        atualizarListaDeVozes,
      )
    }
  }, [])

  useEffect(
    () => () => {
      invalidarFalaAtual()
      if (temporizadorSessaoRef.current !== null) {
        window.clearTimeout(temporizadorSessaoRef.current)
      }
      if (tarefaPdfRef.current !== null) {
        void tarefaPdfRef.current.destroy().catch((erroDeLimpeza: unknown) => {
          console.error('Erro ao liberar o documento PDF:', erroDeLimpeza)
        })
      }
    },
    [invalidarFalaAtual],
  )

  function trocarVozLeitura(valor: string): void {
    setVozLeitura(valor)
    vozLeituraRef.current = valor
    salvarPreferenciasAtuais()
    if (estadoLeituraRef.current === 'lendo') {
      iniciarLeitura(indiceAtualRef.current)
    }
  }

  function trocarVozPersona(valor: string): void {
    setVozPersona(valor)
    vozPersonaRef.current = valor
    salvarPreferenciasAtuais()
  }

  const vozAtual = vozes.find((voz) => voz.voiceURI === vozLeitura)
  const quantidadeTrechos = trechos.length

  return (
    <>
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>

      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">
          pe_d_f
        </div>
        <div>
          <h1>Leitor de PDF</h1>
          <p>Leitura local, no seu ritmo.</p>
        </div>
      </header>

      <main id="conteudo" className="app-main" tabIndex={-1}>
        {!documento && !carregando && (
          <section className="welcome-card" aria-labelledby="titulo-inicial">
            <span className="welcome-icon" aria-hidden="true">
              ▤
            </span>
            <h2 id="titulo-inicial">Seu PDF, em voz alta</h2>
            <p>
              Escolha um arquivo para ler e acompanhar cada trecho diretamente
              na página. O documento permanece no seu dispositivo.
            </p>
            <label className="primary-button welcome-open" htmlFor="campo-pdf">
              Abrir um PDF
            </label>
          </section>
        )}

        {carregando && (
          <p className="notice" role="status">
            Preparando o documento localmente…
          </p>
        )}

        {nomeDoArquivo && (
          <section className="document-heading" aria-live="polite">
            <h2>{nomeDoArquivo}</h2>
            <p>
              {temTextoSelecionavel === false
                ? 'Este PDF não tem texto selecionável.'
                : `${totalPaginas} páginas`}
              {vozAtual ? ` · Voz: ${vozAtual.name}` : ''}
            </p>
          </section>
        )}

        {erro && (
          <p className="notice notice-error" role="alert">
            {erro}
          </p>
        )}
        {mensagem && (
          <p className="notice" role="status">
            {mensagem}
          </p>
        )}
        {avisoLocal && (
          <p className="notice notice-warning" role="status">
            {avisoLocal}
          </p>
        )}
        {avisoFallbackTts && (
          <p className="notice" role="status">
            Áudio online indisponível; usando a voz deste navegador.
          </p>
        )}

        {documento && (
          <section className="reader" aria-label="Leitor do documento">
            <div className="reader-toolbar">
              <span>
                Página {paginaAtual} de {totalPaginas}
              </span>
              {quantidadeTrechos > 0 && (
                <span>
                  Trecho {indiceAtual + 1} de {quantidadeTrechos}
                </span>
              )}
            </div>

            {temTextoSelecionavel === false && (
              <p className="notice notice-warning" role="status">
                Não encontramos texto selecionável neste PDF. Ele pode ser um
                documento escaneado; leitura em voz alta e marca-texto não estão
                disponíveis para páginas sem camada de texto.
              </p>
            )}

            <PdfPage
              key={paginaAtual}
              documento={documento}
              numero={paginaAtual}
              indiceAtivo={indiceAtual}
              aoCarregar={aoCarregarPagina}
              aoSelecionar={selecionarTrecho}
              aoFalhar={aoFalharPagina}
            />
          </section>
        )}

        {comentario && humor !== 'mudo' && (
          <aside className="persona-caption" role="status" aria-live="polite">
            <span className="persona-label">A persona comenta</span>
            <p>{comentario}</p>
          </aside>
        )}
      </main>

      <details className="voice-settings">
        <summary>Ajustes de voz</summary>
        <div className="voice-settings-content">
          <label>
            Voz de leitura
            <select
              value={vozLeitura}
              onChange={(evento) => trocarVozLeitura(evento.target.value)}
              aria-label="Voz de leitura"
              disabled={vozes.length === 0}
            >
              {vozes.length === 0 && <option value="">Nenhuma voz pt-BR</option>}
              {vozes.map((voz) => (
                <option key={voz.voiceURI} value={voz.voiceURI}>
                  {voz.name} ({voz.lang})
                </option>
              ))}
            </select>
          </label>
          <label>
            Voz da persona
            <select
              value={vozPersona}
              onChange={(evento) => trocarVozPersona(evento.target.value)}
              aria-label="Voz da persona"
              disabled={vozes.length === 0}
            >
              {vozes.length === 0 && <option value="">Nenhuma voz pt-BR</option>}
              {vozes.map((voz) => (
                <option key={voz.voiceURI} value={voz.voiceURI}>
                  {voz.name} ({voz.lang})
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>

      <nav className="player-bar" aria-label="Controles do leitor">
        <label className="control-button open-control" htmlFor="campo-pdf">
          Abrir PDF
          <input
            id="campo-pdf"
            className="visually-hidden"
            type="file"
            accept="application/pdf,.pdf"
            aria-label="Abrir arquivo PDF local"
            onChange={(evento) => void aoEscolherArquivo(evento)}
          />
        </label>

        <button
          type="button"
          className="play-control"
          aria-label={estadoLeitura === 'lendo' ? 'Pausar leitura' : 'Reproduzir leitura'}
          aria-pressed={estadoLeitura === 'lendo'}
          disabled={
            trechos.length === 0 ||
            estadoLeitura === 'comentando' ||
            carregando
          }
          onClick={() => {
            if (estadoLeituraRef.current === 'lendo') {
              pausarLeitura()
            } else {
              iniciarLeitura(indiceAtualRef.current)
            }
          }}
        >
          {estadoLeitura === 'lendo' ? 'Pausar' : 'Reproduzir'}
        </button>

        <div className="control-group" aria-label="Navegação por trechos">
          <button
            type="button"
            aria-label="Trecho anterior"
            title="Trecho anterior"
            disabled={!documento || (paginaAtual === 1 && indiceAtual === 0)}
            onClick={() => mudarTrecho(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Próximo trecho"
            title="Próximo trecho"
            disabled={
              !documento ||
              (paginaAtual === totalPaginas &&
                indiceAtual >= Math.max(quantidadeTrechos - 1, 0))
            }
            onClick={() => mudarTrecho(1)}
          >
            ›
          </button>
        </div>

        <div className="control-group page-controls" aria-label="Navegação por páginas">
          <button
            type="button"
            aria-label="Página anterior"
            title="Página anterior"
            disabled={!documento || paginaAtual <= 1}
            onClick={() => alterarPagina(paginaAtual - 1)}
          >
            ⟨
          </button>
          <span aria-live="polite">
            {documento ? `${paginaAtual} / ${totalPaginas}` : '— / —'}
          </span>
          <button
            type="button"
            aria-label="Próxima página"
            title="Próxima página"
            disabled={!documento || paginaAtual >= totalPaginas}
            onClick={() => alterarPagina(paginaAtual + 1)}
          >
            ⟩
          </button>
        </div>

        <label className="compact-select">
          <span>Velocidade</span>
          <select
            value={velocidade}
            aria-label="Velocidade da leitura"
            onChange={(evento) => alterarVelocidade(evento.target.value)}
          >
            {VELOCIDADES.map((opcao) => (
              <option key={opcao} value={opcao}>
                {opcao.toLocaleString('pt-BR')}x
              </option>
            ))}
          </select>
        </label>

        <label className="compact-select humor-select">
          <span>Humor</span>
          <select
            value={humor}
            aria-label="Humor da persona"
            onChange={(evento) => alterarHumor(evento.target.value)}
          >
            <option value="mudo">Mudo</option>
            <option value="leve">Leve</option>
            <option value="acida">Ácida</option>
            <option value="semFiltro">Sem filtro</option>
          </select>
        </label>
      </nav>
    </>
  )
}

export default App
