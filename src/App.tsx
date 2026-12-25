import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import PdfPage from './components/PdfPage'
import { arquivoTemCabecalhoPdf, criarTarefaPdf } from './services/pdf'
import {
  falarComentarioPersona,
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
  ErroWorkerTts,
  obterAudioTts,
  pararAudioTts,
  tocarBlobAudio,
  workerTtsConfigurado,
} from './services/tts'

const TAMANHO_MAXIMO_MB = 50
const TAMANHO_MAXIMO_BYTES = TAMANHO_MAXIMO_MB * 1024 * 1024
const CHAVE_PREFERENCIAS = 'pe-d-f:preferencias'
const CHAVE_TEMA = 'pe-d-f:tema'
const TEMPO_SESSAO_LONGA_MS = 35 * 60 * 1000
const TEMPO_DESISTENCIA_MS = 5 * 60 * 1000
const INTERVALO_PULOS_MS = 15 * 1000
const VELOCIDADES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const LIMITE_CARACTERES_BLOCO = 1100

type EstadoLeitura = 'parado' | 'lendo' | 'pausado' | 'comentando'
type Velocidade = (typeof VELOCIDADES)[number]
type Tema = 'claro' | 'escuro'

interface FraseNoBloco {
  indice: number
  fim: number
}

interface BlocoLeitura {
  inicio: number
  fim: number
  texto: string
  frases: FraseNoBloco[]
  continuacao?: string
}

interface Preferencias {
  velocidade: Velocidade
  humor: HumorPersona
}

interface Progresso {
  pagina: number
  indiceTrecho: number
  visitadoEm: number
}

type RetryAudioNeural =
  | {
      tipo: 'leitura'
      pagina: number
      indice: number
      textoContinuacao?: string
    }
  | {
      tipo: 'persona'
      pagina: number
      indice: number
      fala: string
      retomar: boolean
    }

const PREFERENCIAS_PADRAO: Preferencias = {
  velocidade: 1,
  humor: 'acida',
}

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

function carregarTema(): Tema {
  try {
    const temaSalvo = localStorage.getItem(CHAVE_TEMA)
    if (temaSalvo === 'claro' || temaSalvo === 'escuro') {
      return temaSalvo
    }
  } catch (erro) {
    console.error('Não foi possível carregar o tema salvo:', erro)
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'escuro'
    : 'claro'
}

function chaveDoProgresso(nome: string, tamanho: number): string {
  return `pe-d-f:progresso:${encodeURIComponent(nome)}:${tamanho}`
}

function chaveLegadaDoProgresso(
  nome: string,
  tamanho: number,
  paginas: number,
): string {
  return `${chaveDoProgresso(nome, tamanho)}:${paginas}`
}

function criarBlocoLeitura(
  trechos: readonly TrechoPdf[],
  inicio: number,
  textoContinuacao?: string,
): BlocoLeitura | null {
  const frases: FraseNoBloco[] = []
  let texto = textoContinuacao ?? ''
  let indice = inicio
  let continuacao: string | undefined

  if (textoContinuacao !== undefined) {
    const limite = textoContinuacao.lastIndexOf(' ', LIMITE_CARACTERES_BLOCO)
    const pontoDeCorte =
      textoContinuacao.length > LIMITE_CARACTERES_BLOCO
        ? limite > 0
          ? limite
          : LIMITE_CARACTERES_BLOCO
        : textoContinuacao.length
    texto = textoContinuacao.slice(0, pontoDeCorte)
    continuacao = textoContinuacao.slice(pontoDeCorte).trim()
    frases.push({ indice, fim: texto.length })
    indice += 1
    return {
      inicio,
      fim: indice,
      texto,
      frases,
      ...(continuacao ? { continuacao } : {}),
    }
  }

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

    if (texto === '' && trecho.textoLimpo.length > LIMITE_CARACTERES_BLOCO) {
      const limite = trecho.textoLimpo.lastIndexOf(' ', LIMITE_CARACTERES_BLOCO)
      const pontoDeCorte =
        limite > 0 ? limite : LIMITE_CARACTERES_BLOCO
      texto = trecho.textoLimpo.slice(0, pontoDeCorte)
      continuacao = trecho.textoLimpo.slice(pontoDeCorte).trim()
      frases.push({ indice, fim: texto.length })
      indice += 1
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
    : {
        inicio,
        fim: indice,
        texto,
        frases,
        ...(continuacao ? { continuacao } : {}),
      }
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
  const [tema, setTema] = useState<Tema>(carregarTema)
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
  const [comentario, setComentario] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [isLoadingAudio, setIsLoadingAudio] = useState(false)
  const [temTextoSelecionavel, setTemTextoSelecionavel] = useState<
    boolean | null
  >(null)
  const [avisoLocal, setAvisoLocal] = useState(preferenciasIniciais.erro)
  const [erroAudioNeural, setErroAudioNeural] = useState('')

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
  const tokenUtteranceRef = useRef(0)
  const controladorTtsRef = useRef<AbortController | null>(null)
  const controladorComentarioIndependenteRef =
    useRef<AbortController | null>(null)
  const tokenComentarioIndependenteRef = useRef(0)
  const cancelarReproducaoRef = useRef<(() => void) | null>(null)
  const retryAudioRef = useRef<RetryAudioNeural | null>(null)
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
  const funcaoFalarTrechoRef = useRef<(indice: number) => void>(() => undefined)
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
  const funcaoPausarLeituraRef = useRef<() => void>(() => undefined)
  const funcaoNavegarPaginaRef = useRef<(direcao: -1 | 1) => void>(
    () => undefined,
  )

  useEffect(() => {
    document.documentElement.dataset.theme = tema
    document.documentElement.style.colorScheme =
      tema === 'escuro' ? 'dark' : 'light'
  }, [tema])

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
    setIsLoadingAudio(false)
    if (temporizadorComentarioRef.current !== null) {
      window.clearTimeout(temporizadorComentarioRef.current)
      temporizadorComentarioRef.current = null
    }
  }, [])

  function cancelarComentarioIndependente(limparLegenda = true): void {
    tokenComentarioIndependenteRef.current += 1
    controladorComentarioIndependenteRef.current?.abort()
    controladorComentarioIndependenteRef.current = null
    if (limparLegenda) {
      setComentario('')
    }
  }

  function dispararComentarioIndependente(gatilho: GatilhoFala): void {
    cancelarComentarioIndependente()
    if (humorRef.current === 'mudo' || !workerTtsConfigurado()) {
      return
    }

    const fala = sortearComentario(
      gatilho,
      humorRef.current,
      {},
      Date.now(),
      { ignorarCooldown: true, ignorarLimite: true },
    )
    if (fala === null) {
      return
    }

    const token = tokenComentarioIndependenteRef.current
    const controlador = new AbortController()
    controladorComentarioIndependenteRef.current = controlador
    setComentario(fala)

    void falarComentarioPersona(fala, controlador.signal, {
      pagina: paginaAtualRef.current,
      indiceTrecho: indiceAtualRef.current + 1,
    })
      .catch((erroComentario: unknown) => {
        if (
          token !== tokenComentarioIndependenteRef.current ||
          (erroComentario instanceof Error &&
            erroComentario.name === 'AbortError')
        ) {
          return
        }
        console.warn('Falha ao reproduzir o comentário neural da persona.', {
          pagina: paginaAtualRef.current,
          indiceTrecho: indiceAtualRef.current + 1,
          motivo:
            erroComentario instanceof Error
              ? erroComentario.message
              : String(erroComentario),
        })
      })
      .finally(() => {
        if (token === tokenComentarioIndependenteRef.current) {
          controladorComentarioIndependenteRef.current = null
          setComentario('')
        }
      })
  }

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

  function salvarPreferenciasAtuais(): void {
    try {
      const preferencias: Preferencias = {
        velocidade: velocidadeRef.current,
        humor: humorRef.current,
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
    falaRepetida?: string,
  ): boolean {
    if (
      humorRef.current === 'mudo' ||
      estadoLeituraRef.current === 'comentando' ||
      !workerTtsConfigurado()
    ) {
      return false
    }

    const fala =
      falaRepetida ?? sortearComentario(gatilho, humorRef.current, contexto)
    if (fala === null) {
      return false
    }

    cancelarComentarioIndependente(false)
    retornoComentarioRef.current =
      estadoLeituraRef.current === 'lendo'
        ? 'lendo'
        : estadoLeituraRef.current
    retomarAposComentarioRef.current = retomar
    invalidarFalaAtual()
    atualizarEstado('comentando')
    setComentario(fala)
    setErroAudioNeural('')
    retryAudioRef.current = null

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
    const controlador = new AbortController()
    controladorTtsRef.current = controlador
    setIsLoadingAudio(true)
    void obterAudioPersona(fala, controlador.signal, {
      pagina: paginaAtualRef.current,
      indiceTrecho: indiceAtualRef.current + 1,
    })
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
              setErroAudioNeural('')
              retryAudioRef.current = null
              setIsLoadingAudio(false)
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
        const statusHttp =
          erroAudio instanceof ErroWorkerTts
            ? erroAudio.status
            : 'indisponível'
        const motivo =
          erroAudio instanceof Error ? erroAudio.message : String(erroAudio)
        console.warn('Falha no áudio neural da persona.', {
          pagina: paginaAtualRef.current,
          indiceTrecho: indiceAtualRef.current + 1,
          statusHttp: motivo === 'timeout' ? 'timeout' : statusHttp,
          motivo,
        })
        pararAudioTts()
        setComentario('')
        setIsLoadingAudio(false)
        setErroAudioNeural('Não foi possível carregar o áudio neural neste momento.')
        retryAudioRef.current =
          trechosRef.current.length > 0
            ? {
                tipo: 'persona',
                pagina: paginaAtualRef.current,
                indice: indiceAtualRef.current,
                fala,
                retomar: retomarAposComentarioRef.current,
              }
            : null
        atualizarEstado('pausado')
      })
      .finally(() => {
        if (token === tokenUtteranceRef.current) {
          setIsLoadingAudio(false)
        }
      })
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

  function iniciarBlocoTts(indice: number, textoContinuacao?: string): void {
    retryAudioRef.current = null
    const bloco = criarBlocoLeitura(
      trechosRef.current,
      indice,
      textoContinuacao,
    )
    if (bloco === null) {
      setIsLoadingAudio(false)
      atualizarEstado('pausado')
      return
    }
    const token = ++tokenUtteranceRef.current
    const paginaSolicitada = paginaAtualRef.current
    const controlador = new AbortController()
    controladorTtsRef.current = controlador

    setIsLoadingAudio(true)
    void obterAudioTts(bloco.texto, 'leitura', controlador.signal, {
      pagina: paginaSolicitada,
      indiceTrecho: indice + 1,
    })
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
            velocidade: velocidadeRef.current,
            onInicio: () => {
              if (token !== tokenUtteranceRef.current) {
                return
              }
              setIsLoadingAudio(false)
              setErroAudioNeural('')
              retryAudioRef.current = null
            },
            onProgresso: (fracao) => {
              if (token !== tokenUtteranceRef.current) {
                return
              }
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
        if (bloco.continuacao !== undefined) {
          iniciarBlocoTts(ultimoIndice, bloco.continuacao)
        } else {
          avancarAposTrecho(ultimoIndice)
        }
      })
      .catch((erroAudio: unknown) => {
        controladorTtsRef.current = null
        if (token !== tokenUtteranceRef.current) {
          return
        }
        setIsLoadingAudio(false)
        if (erroAudio instanceof Error && erroAudio.name === 'AbortError') {
          return
        }
        const statusHttp =
          erroAudio instanceof ErroWorkerTts
            ? erroAudio.status
            : 'indisponível'
        const mensagemErro =
          erroAudio instanceof Error ? erroAudio.message : String(erroAudio)
        console.warn(
          'Falha ao carregar ou reproduzir o áudio neural.',
          {
            pagina: paginaSolicitada,
            indiceTrecho: indice + 1,
            statusHttp:
              mensagemErro === 'timeout' ? 'timeout' : statusHttp,
            motivo: mensagemErro,
          },
        )
        pararAudioTts()
        atualizarEstado('pausado')
        atualizarIndice(indice)
        salvarProgresso(paginaSolicitada, indice)
        setErroAudioNeural(
          'Não foi possível carregar o áudio neural neste momento.',
        )
        retryAudioRef.current = {
          tipo: 'leitura',
          pagina: paginaSolicitada,
          indice,
          ...(textoContinuacao !== undefined ? { textoContinuacao } : {}),
        }
      })
      .finally(() => {
        if (token === tokenUtteranceRef.current) {
          setIsLoadingAudio(false)
        }
      })
  }

  function tentarNovamenteAudioNeural(): void {
    const tentativa = retryAudioRef.current
    if (
      tentativa === null ||
      tentativa.pagina !== paginaAtualRef.current ||
      !workerTtsConfigurado()
    ) {
      return
    }

    retryAudioRef.current = null
    setErroAudioNeural('')
    setComentario('')
    if (tentativa.tipo === 'persona') {
      dispararPersona('madrugada', {}, tentativa.retomar, tentativa.fala)
      return
    }
    atualizarIndice(tentativa.indice)
    atualizarEstado('lendo')
    iniciarBlocoTts(tentativa.indice, tentativa.textoContinuacao)
  }

  function iniciarFalaDoTrecho(
    indice: number,
  ): void {
    if (trechosRef.current[indice] === undefined) {
      atualizarEstado('pausado')
      return
    }
    iniciarBlocoTts(indice)
  }

  useEffect(() => {
    funcaoFalarTrechoRef.current = iniciarFalaDoTrecho
  })

  function iniciarLeitura(indice: number): void {
    if (documentoRef.current === null || trechosRef.current.length === 0) {
      setMensagem('Abra um PDF com texto selecionável para iniciar a leitura.')
      return
    }
    if (!workerTtsConfigurado()) {
      retryAudioRef.current = null
      setErroAudioNeural(
        'A voz neural não está configurada. Não é possível iniciar a leitura.',
      )
      return
    }

    const indiceSeguro = Math.max(
      0,
      Math.min(indice, trechosRef.current.length - 1),
    )
    cancelarComentarioIndependente()
    invalidarFalaAtual()
    atualizarIndice(indiceSeguro)
    atualizarEstado('lendo')
    setComentario('')
    setErroAudioNeural('')
    retryAudioRef.current = null
    setErro('')
    setMensagem('')
    inicioLeituraRef.current ??= Date.now()
    inicioContinuidadeRef.current ??= Date.now()
    agendarAlertaSessaoLonga()

    let gatilhoInicio: GatilhoFala = 'inicioLeitura'
    if (!madrugadaVerificadaRef.current) {
      madrugadaVerificadaRef.current = true
      const hora = new Date().getHours()
      if (hora >= 0 && hora < 5) {
        gatilhoInicio = 'madrugada'
      }
    }
    funcaoFalarTrechoRef.current(indiceSeguro)
    dispararComentarioIndependente(gatilhoInicio)
  }

  useEffect(() => {
    funcaoIniciarLeituraRef.current = iniciarLeitura
  })

  useEffect(() => {
    funcaoPausarLeituraRef.current = pausarLeitura
    funcaoNavegarPaginaRef.current = (direcao) => {
      alterarPagina(
        paginaAtualRef.current + direcao,
        estadoLeituraRef.current === 'lendo',
      )
    }
  })

  useEffect(() => {
    if (!('mediaSession' in navigator)) {
      return
    }
    const mediaSession = navigator.mediaSession
    const registrarAcoes: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => funcaoIniciarLeituraRef.current(indiceAtualRef.current)],
      ['pause', () => funcaoPausarLeituraRef.current()],
      ['nexttrack', () => funcaoNavegarPaginaRef.current(1)],
      ['previoustrack', () => funcaoNavegarPaginaRef.current(-1)],
    ]
    const registradas: MediaSessionAction[] = []

    for (const [acao, handler] of registrarAcoes) {
      try {
        mediaSession.setActionHandler(acao, handler)
        registradas.push(acao)
      } catch (erroAcao) {
        console.warn(`A ação Media Session "${acao}" não está disponível.`, erroAcao)
      }
    }

    return () => {
      for (const acao of registradas) {
        try {
          mediaSession.setActionHandler(acao, null)
        } catch (erroAcao) {
          console.warn(`Não foi possível limpar a ação Media Session "${acao}".`, erroAcao)
        }
      }
      mediaSession.metadata = null
      mediaSession.playbackState = 'none'
    }
  }, [])

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return
    }
    const mediaSession = navigator.mediaSession
    if (!nomeDoArquivo || !documento) {
      mediaSession.metadata = null
      mediaSession.playbackState = 'none'
      return
    }
    mediaSession.metadata = new MediaMetadata({
      title: nomeDoArquivo,
      artist: 'pe_d_f — Leitor de PDF',
      album: `Página ${paginaAtual} de ${totalPaginas}`,
    })
    mediaSession.playbackState =
      (estadoLeitura === 'lendo' || estadoLeitura === 'comentando') &&
      !isLoadingAudio
        ? 'playing'
        : estadoLeitura === 'parado'
          ? 'none'
          : 'paused'
  }, [
    documento,
    estadoLeitura,
    isLoadingAudio,
    nomeDoArquivo,
    paginaAtual,
    totalPaginas,
  ])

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
    cancelarComentarioIndependente()
    invalidarFalaAtual()
    retryAudioRef.current = null
    setErroAudioNeural('')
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
      dispararComentarioIndependente('pausaRepetida')
    } else if (gatilho) {
      dispararComentarioIndependente('pulouBloco')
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
    const gatilhoPausa: GatilhoFala = repetiu
      ? 'pausaRepetida'
      : duracao < TEMPO_DESISTENCIA_MS
        ? 'desistenciaRapida'
        : 'pausaLeitura'
    dispararComentarioIndependente(gatilhoPausa)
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
        dispararComentarioIndependente('pausaRepetida')
        return
      }
      iniciarLeitura(destino)
      if (pulou) {
        dispararComentarioIndependente('pulouBloco')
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
    cancelarComentarioIndependente()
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

      const chave = chaveDoProgresso(arquivo.name, arquivo.size)
      chaveProgressoRef.current = chave
      let progresso: Progresso | null = null
      try {
        const salvo =
          localStorage.getItem(chave) ??
          localStorage.getItem(
            chaveLegadaDoProgresso(
              arquivo.name,
              arquivo.size,
              carregado.numPages,
            ),
          )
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
    if (selecionada >= 1.75 && !estavaLendo) {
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
  }

  function alternarTema(): void {
    const proximoTema = tema === 'escuro' ? 'claro' : 'escuro'
    setTema(proximoTema)
    try {
      localStorage.setItem(CHAVE_TEMA, proximoTema)
    } catch (erroLocal) {
      console.error('Não foi possível salvar o tema localmente:', erroLocal)
      setAvisoLocal('Não foi possível salvar o tema neste navegador.')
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
    if (novoHumor === 'mudo') {
      cancelarComentarioIndependente()
    }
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
    return () => {
      tokenUtteranceRef.current += 1
      controladorTtsRef.current?.abort()
      tokenComentarioIndependenteRef.current += 1
      controladorComentarioIndependenteRef.current?.abort()
      cancelarReproducaoRef.current?.()
      pararAudioTts()
      if (temporizadorSessaoRef.current !== null) {
        window.clearTimeout(temporizadorSessaoRef.current)
      }
      if (tarefaPdfRef.current !== null) {
        void tarefaPdfRef.current.destroy().catch((erroDeLimpeza: unknown) => {
          console.error('Erro ao liberar o documento PDF:', erroDeLimpeza)
        })
      }
    }
  }, [])

  const quantidadeTrechos = trechos.length

  return (
    <>
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>

      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">
          p_d
        </div>
        <div className="app-brand-copy">
          <p>LEITURA ACESSÍVEL</p>
          <h1>pe_d_f</h1>
        </div>
        {documento && (
          <div className="app-current-book" aria-live="polite">
            <strong>{nomeDoArquivo}</strong>
            <span>
              Página {paginaAtual} de {totalPaginas}
            </span>
          </div>
        )}
        <button
          type="button"
          className="theme-toggle"
          aria-label={tema === 'escuro' ? 'Ativar tema claro' : 'Ativar tema escuro'}
          aria-pressed={tema === 'escuro'}
          onClick={alternarTema}
        >
          <span aria-hidden="true">{tema === 'escuro' ? '☀' : '☾'}</span>
          <span>{tema === 'escuro' ? 'Claro' : 'Escuro'}</span>
        </button>
      </header>

      <main id="conteudo" className="app-main" tabIndex={-1}>
        <p className="privacy-note" role="note">
          <span aria-hidden="true">🔒 </span>
          O PDF é processado localmente; trechos de texto são enviados ao
          serviço TTS para gerar a voz neural.
        </p>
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
        {erroAudioNeural && (
          <div
            className="notice notice-error"
            role="alert"
            aria-live="assertive"
          >
            <p>{erroAudioNeural}</p>
            {retryAudioRef.current !== null &&
              retryAudioRef.current.pagina === paginaAtual && (
                <button
                  type="button"
                  className="control-button"
                  onClick={tentarNovamenteAudioNeural}
                >
                  Tentar novamente
                </button>
              )}
          </div>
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

      <nav className="player-bar" aria-label="Controles do leitor">
        <div className="player-track-info">
          <strong>{nomeDoArquivo || 'Abra um PDF para começar'}</strong>
          {isLoadingAudio ? (
            <span
              className="audio-loading"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <span className="audio-loading-spinner" aria-hidden="true" />
              Carregando áudio...
            </span>
          ) : (
            <span className="player-state" aria-live="polite">
              {estadoLeitura === 'lendo'
                ? 'Reproduzindo'
                : estadoLeitura === 'comentando'
                  ? 'Comentário da persona'
                  : estadoLeitura === 'pausado'
                    ? 'Pausado'
                    : 'Pronto para ler'}
            </span>
          )}
        </div>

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
          <span aria-hidden="true" className="player-play-icon">
            {estadoLeitura === 'lendo' ? 'Ⅱ' : '▶'}
          </span>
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
