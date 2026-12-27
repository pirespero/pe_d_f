import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import PdfPage from './components/PdfPage'
import { arquivoTemCabecalhoPdf, criarTarefaPdf } from './services/pdf'
import {
  falarComentarioPersona,
  falarSobreTrechoDoLivro,
  limparCacheComentarios,
  resetarSessaoPersona,
  sortearComentario,
  type ContextoFala,
  type GatilhoFala,
} from './services/persona'
import { limparTexto, type TrechoPdf } from './services/textProcessing'
import { type HumorPersona } from './services/falas'
import {
  obterChaveGemini,
  obterTokenSessao,
  salvarChaveGemini,
  salvarTokenSessao,
  workerRequest,
  type PreferenciasRemotas,
  type ProgressoRemoto,
  type Usuario,
  WorkerApiError,
} from './services/account'
import {
  atualizarVelocidadeAudio,
  definirVozTts,
  ErroWorkerTts,
  limparCacheLocalTts,
  obterAudioTts,
  pararAudioTts,
  tocarBlobAudio,
  workerTtsConfigurado,
} from './services/tts'
import {
  validarEmail,
  validarNome,
  validarSenhaCadastro,
  validarSenhaLogin,
  vozDisponivel,
  VOZES_DISPONIVEIS,
} from './services/validation'

const TAMANHO_MAXIMO_MB = 50
const TAMANHO_MAXIMO_BYTES = TAMANHO_MAXIMO_MB * 1024 * 1024
const CHAVE_PREFERENCIAS = 'pe-d-f:preferencias'
const CHAVE_TEMA = 'pe-d-f:tema'
const TEMPO_SESSAO_LONGA_MS = 35 * 60 * 1000
const TEMPO_DESISTENCIA_MS = 5 * 60 * 1000
const INTERVALO_PULOS_MS = 15 * 1000
const VELOCIDADES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const LIMITE_CARACTERES_BLOCO = 1100

type EstadoLeitura = 'parado' | 'lendo' | 'pausado'
type Velocidade = (typeof VELOCIDADES)[number]
type Tema = 'claro' | 'escuro'

interface EventoInstalacaoAdiada extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

function temaParaAplicacao(tema: string): Tema | null {
  if (tema === 'papel' || tema === 'claro') return 'claro'
  if (tema === 'noturno' || tema === 'escuro') return 'escuro'
  return null
}

function temaParaApi(tema: Tema): string {
  return tema === 'claro' ? 'papel' : 'noturno'
}

function instalacaoIosDisponivel(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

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
  voz: string
}

interface Progresso {
  pagina: number
  indiceTrecho: number
  visitadoEm: number
}

interface RetryAudioNeural {
  pagina: number
  indice: number
}

interface OpcoesDisparoPersona {
  falaForcada?: string
  ignorarLimites?: boolean
  somenteCache?: boolean
}

const PREFERENCIAS_PADRAO: Preferencias = {
  velocidade: 1,
  humor: 'acida',
  voz: 'Puck',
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
        voz: vozDisponivel(objeto.voz)
          ? objeto.voz
          : PREFERENCIAS_PADRAO.voz,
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
    if (texto.length >= LIMITE_CARACTERES_BLOCO) {
      break
    }
  }

  return frases.length === 0
    ? null
    : {
        inicio,
        fim: indice,
        texto,
        frases,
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
  const [voz, setVoz] = useState(preferenciasIniciais.preferencias.voz)
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [estante, setEstante] = useState<ProgressoRemoto[]>([])
  const [modal, setModal] = useState<
    'auth' | 'settings' | 'terms' | 'reset' | null
  >(() =>
    new URLSearchParams(window.location.search).has('reset') ? 'reset' : null,
  )
  const [resetToken, setResetToken] = useState(
    () => new URLSearchParams(window.location.search).get('reset') ?? '',
  )
  const [modalAnterior, setModalAnterior] = useState<'auth' | 'settings'>('auth')
  const [eventoInstalacao, setEventoInstalacao] =
    useState<EventoInstalacaoAdiada | null>(null)
  const [appInstalado, setAppInstalado] = useState(() => {
    const displayMode = window.matchMedia('(display-mode: standalone)')
    const instalacaoIos =
      'standalone' in navigator && navigator.standalone === true
    return displayMode.matches || instalacaoIos
  })
  const [suporteInstalacaoIos] = useState(instalacaoIosDisponivel)
  const [mostrarDicaInstalacaoIos, setMostrarDicaInstalacaoIos] =
    useState(false)
  const [modoAuth, setModoAuth] = useState<'login' | 'cadastro'>('login')
  const [esqueciSenha, setEsqueciSenha] = useState(false)
  const [nomeAuth, setNomeAuth] = useState('')
  const [emailAuth, setEmailAuth] = useState('')
  const [senhaAuth, setSenhaAuth] = useState('')
  const [novaSenha, setNovaSenha] = useState('')
  const [mostrarSenhaAuth, setMostrarSenhaAuth] = useState(false)
  const [feedbackRecuperacaoSenha, setFeedbackRecuperacaoSenha] = useState('')
  const [aceiteTermos, setAceiteTermos] = useState(false)
  const [termosLidos, setTermosLidos] = useState(false)
  const [manterConectado, setManterConectado] = useState(true)
  const [carregandoConta, setCarregandoConta] = useState(false)
  const [chaveGemini, setChaveGemini] = useState(obterChaveGemini)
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
  const [comentarioLivroEmAndamento, setComentarioLivroEmAndamento] =
    useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [isLoadingAudio, setIsLoadingAudio] = useState(false)
  const [amostraTocando, setAmostraTocando] = useState(false)
  const [temTextoSelecionavel, setTemTextoSelecionavel] = useState<
    boolean | null
  >(null)
  const [avisoLocal, setAvisoLocal] = useState(preferenciasIniciais.erro)
  const [erroAudioNeural, setErroAudioNeural] = useState('')
  const retomarTituloRef = useRef<string | null>(null)
  const paginaPendenteAuthRef = useRef<number | null>(null)
  const termosScrollRef = useRef<HTMLDivElement | null>(null)
  const amostraAudioRef = useRef<HTMLAudioElement | null>(null)

  const tarefaPdfRef = useRef<PDFDocumentLoadingTask | null>(null)
  const campoPdfRef = useRef<HTMLInputElement | null>(null)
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
  const controladorComentarioLivroRef = useRef<AbortController | null>(null)
  const tokenComentarioLivroRef = useRef(0)
  const leituraTtsEmAndamentoRef = useRef(false)
  const cancelarReproducaoRef = useRef<(() => void) | null>(null)
  const retryAudioRef = useRef<RetryAudioNeural | null>(null)
  const temporizadorSessaoRef = useRef<number | null>(null)
  const inicioLeituraRef = useRef<number | null>(null)
  const inicioContinuidadeRef = useRef<number | null>(null)
  const sessaoLongaDisparadaRef = useRef(false)
  const paginaRestauradaRef = useRef<number | null>(null)
  const indiceRestauradoRef = useRef(0)
  const lerAposCarregarPaginaRef = useRef(false)
  const ultimaPaginaComentadaRef = useRef(false)
  const ultimaPaginaAnteriorRef = useRef(false)
  const pulosRecentesRef = useRef<number[]>([])
  const repeticoesRef = useRef<{ indice: number; vezes: number } | null>(null)
  const funcaoFalarTrechoRef = useRef<(indice: number) => void>(() => undefined)
  const funcaoIniciarLeituraRef = useRef<(indice: number) => void>(
    () => undefined,
  )
  const funcaoDispararPersonaRef = useRef<
    (
      gatilho: GatilhoFala,
      contexto?: ContextoFala,
      opcoes?: OpcoesDisparoPersona,
    ) => boolean
  >(() => false)
  const funcaoPausarLeituraRef = useRef<() => void>(() => undefined)
  const funcaoNavegarPaginaRef = useRef<(direcao: -1 | 1) => void>(
    () => undefined,
  )
  const funcaoAlterarPaginaRef = useRef<(pagina: number) => void>(() => undefined)

  const pararAmostra = () => {
    const audio = amostraAudioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
      amostraAudioRef.current = null
    }
    setAmostraTocando(false)
  }

  const alterarModal = (
    novoModal: 'auth' | 'settings' | 'terms' | 'reset' | null,
  ) => {
    pararAmostra()
    setModal(novoModal)
  }

  const alterarVoz = (novaVoz: string) => {
    pararAmostra()
    setVoz(novaVoz)
  }

  const abrirTermos = () => {
    setMostrarSenhaAuth(false)
    setModalAnterior(modal === 'settings' ? 'settings' : 'auth')
    setTermosLidos(false)
    alterarModal('terms')
  }

  async function instalarApp(): Promise<void> {
    if (!eventoInstalacao) {
      setMostrarDicaInstalacaoIos(true)
      return
    }

    try {
      await eventoInstalacao.prompt()
      const { outcome } = await eventoInstalacao.userChoice
      if (outcome === 'accepted') setAppInstalado(true)
      setEventoInstalacao(null)
    } catch (erroInstalacao) {
      console.error('Não foi possível iniciar a instalação do app:', erroInstalacao)
      setAvisoLocal('Não foi possível iniciar a instalação do app neste navegador.')
      setEventoInstalacao(null)
    }
  }

  const fecharModal = () => {
    setMostrarSenhaAuth(false)
    if (modal === 'reset') {
      setResetToken('')
      setNovaSenha('')
      setModoAuth('login')
      setEsqueciSenha(false)
      setErro('')
    } else if (modal === 'auth') {
      setEsqueciSenha(false)
      setFeedbackRecuperacaoSenha('')
      setErro('')
    }
    alterarModal(
      modal === 'terms' ? modalAnterior : modal === 'reset' ? 'auth' : null,
    )
  }

  const reproduzirAmostra = () => {
    const audioAtual = amostraAudioRef.current
    if (audioAtual) {
      audioAtual.pause()
      audioAtual.currentTime = 0
      amostraAudioRef.current = null
      setAmostraTocando(false)
      return
    }

    const audio = new Audio(`/vozes/${voz.toLowerCase()}.mp3`)
    amostraAudioRef.current = audio
    audio.onended = () => {
      if (amostraAudioRef.current !== audio) return
      amostraAudioRef.current = null
      setAmostraTocando(false)
    }
    audio.onerror = () => {
      if (amostraAudioRef.current !== audio) return
      amostraAudioRef.current = null
      setAmostraTocando(false)
      setAvisoLocal(`Amostra de áudio para a voz ${voz} ainda não está disponível.`)
    }
    setAmostraTocando(true)
    void audio.play().catch(() => {
      if (amostraAudioRef.current !== audio) return
      amostraAudioRef.current = null
      setAmostraTocando(false)
      setAvisoLocal(`Amostra de áudio para a voz ${voz} ainda não está disponível.`)
    })
  }

  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('reset')) return
    url.searchParams.delete('reset')
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    )
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = tema
    document.documentElement.style.colorScheme =
      tema === 'escuro' ? 'dark' : 'light'
  }, [tema])

  useEffect(() => {
    definirVozTts(voz)
  }, [voz])

  useEffect(() => {
    const displayMode = window.matchMedia('(display-mode: standalone)')
    const atualizarInstalado = () => {
      const instalacaoIos =
        'standalone' in navigator && navigator.standalone === true
      setAppInstalado(displayMode.matches || instalacaoIos)
    }
    const aoAntesDeInstalar = (evento: Event) => {
      evento.preventDefault()
      setEventoInstalacao(evento as EventoInstalacaoAdiada)
    }
    const aoInstalar = () => {
      setAppInstalado(true)
      setEventoInstalacao(null)
    }
    displayMode.addEventListener('change', atualizarInstalado)
    window.addEventListener('beforeinstallprompt', aoAntesDeInstalar)
    window.addEventListener('appinstalled', aoInstalar)

    return () => {
      displayMode.removeEventListener('change', atualizarInstalado)
      window.removeEventListener('beforeinstallprompt', aoAntesDeInstalar)
      window.removeEventListener('appinstalled', aoInstalar)
    }
  }, [])

  useEffect(() => {
    let ativo = true
    if (!obterTokenSessao()) {
      return
    }

    void workerRequest<{
      usuario: Usuario
      preferencias: PreferenciasRemotas
    }>('/auth/me')
      .then(async (resposta) => {
        if (!ativo) return
        setUsuario(resposta.usuario)
        const velocidadeSalva = VELOCIDADES.find(
          (opcao) => opcao === resposta.preferencias.velocidade,
        )
        if (velocidadeSalva) {
          setVelocidade(velocidadeSalva)
          velocidadeRef.current = velocidadeSalva
        }
        const humorSalvo = (
          ['mudo', 'leve', 'acida', 'semFiltro'] as const
        ).find((opcao) => opcao === resposta.preferencias.humor_persona)
        if (humorSalvo) {
          setHumor(humorSalvo)
          humorRef.current = humorSalvo
        }
        if (vozDisponivel(resposta.preferencias.voz)) {
          alterarVoz(resposta.preferencias.voz)
        }
        const temaSalvo = temaParaAplicacao(resposta.preferencias.tema)
        if (temaSalvo) {
          setTema(temaSalvo)
        }
        try {
          const resultado = await workerRequest<{ estante: ProgressoRemoto[] }>(
            '/api/estante',
          )
          if (ativo) setEstante(resultado.estante)
        } catch (erroEstante) {
          if (ativo) {
            setAvisoLocal(
              erroEstante instanceof Error
                ? `Não foi possível carregar sua estante: ${erroEstante.message}`
                : 'Não foi possível carregar sua estante.',
            )
          }
        }
      })
      .catch((erroSessao: unknown) => {
        if (!ativo) return
        if (erroSessao instanceof WorkerApiError && erroSessao.status === 401) {
          salvarTokenSessao(null)
          setAvisoLocal('Sua sessão expirou. Entre novamente.')
        } else {
          setAvisoLocal(
            erroSessao instanceof Error
              ? `Não foi possível restaurar sua sessão: ${erroSessao.message}`
              : 'Não foi possível restaurar sua sessão.',
          )
        }
      })

    return () => {
      ativo = false
    }
  }, [])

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
    leituraTtsEmAndamentoRef.current = false
    cancelarReproducaoRef.current?.()
    cancelarReproducaoRef.current = null
    pararAudioTts()
    setIsLoadingAudio(false)
  }, [])

  function cancelarComentarioIndependente(limparLegenda = true): void {
    tokenComentarioIndependenteRef.current += 1
    controladorComentarioIndependenteRef.current?.abort()
    controladorComentarioIndependenteRef.current = null
    if (limparLegenda) {
      setComentario('')
    }
  }

  function cancelarComentarioLivro(): void {
    tokenComentarioLivroRef.current += 1
    controladorComentarioLivroRef.current?.abort()
    controladorComentarioLivroRef.current = null
    setComentarioLivroEmAndamento(false)
  }

  async function comentarPaginaAtual(): Promise<void> {
    if (
      documentoRef.current === null ||
      trechosRef.current.length === 0 ||
      humorRef.current === 'mudo' ||
      estadoLeituraRef.current === 'lendo' ||
      leituraTtsEmAndamentoRef.current
    ) {
      return
    }

    const textoPagina = limparTexto(
      trechosRef.current.map((trecho) => trecho.textoLimpo).join(' '),
    ).slice(0, 500)
    if (!textoPagina) {
      return
    }

    cancelarComentarioIndependente()
    cancelarComentarioLivro()
    const token = ++tokenComentarioLivroRef.current
    const controlador = new AbortController()
    controladorComentarioLivroRef.current = controlador
    setComentarioLivroEmAndamento(true)
    setComentario('')

    try {
      await falarSobreTrechoDoLivro(textoPagina, {
        humor: humorRef.current,
        titulo: nomeDoArquivo,
        signal: controlador.signal,
        contexto: {
          pagina: paginaAtualRef.current,
          indiceTrecho: indiceAtualRef.current + 1,
        },
        aoPreparar: (texto) => {
          if (token === tokenComentarioLivroRef.current) {
            setComentario(texto)
          }
        },
        aoAviso: (aviso) => {
          if (token === tokenComentarioLivroRef.current) {
            setAvisoLocal(aviso)
          }
        },
      })
    } catch (erroComentario: unknown) {
      if (
        token === tokenComentarioLivroRef.current &&
        !(erroComentario instanceof Error && erroComentario.name === 'AbortError')
      ) {
        console.warn('Não foi possível gerar o comentário contextual.', {
          pagina: paginaAtualRef.current,
          motivo:
            erroComentario instanceof Error
              ? erroComentario.message
              : String(erroComentario),
        })
      }
    } finally {
      if (token === tokenComentarioLivroRef.current) {
        controladorComentarioLivroRef.current = null
        setComentarioLivroEmAndamento(false)
      }
    }
  }

  function dispararComentarioIndependente(
    gatilho: GatilhoFala,
    contexto: ContextoFala = {},
    opcoes: OpcoesDisparoPersona = {},
  ): boolean {
    const somenteCache =
      opcoes.somenteCache ??
      (estadoLeituraRef.current === 'lendo' ||
        leituraTtsEmAndamentoRef.current)
    if (
      humorRef.current === 'mudo' ||
      (!somenteCache && !workerTtsConfigurado()) ||
      ((estadoLeituraRef.current === 'lendo' ||
        leituraTtsEmAndamentoRef.current) &&
        !somenteCache)
    ) {
      return false
    }

    const fala =
      opcoes.falaForcada ??
      sortearComentario(
        gatilho,
        humorRef.current,
        contexto,
        Date.now(),
        opcoes.ignorarLimites
          ? { ignorarCooldown: true, ignorarLimite: true }
          : {},
      )
    if (fala === null) {
      return false
    }

    cancelarComentarioIndependente(false)
    const token = tokenComentarioIndependenteRef.current
    const controlador = new AbortController()
    controladorComentarioIndependenteRef.current = controlador
    if (!somenteCache) {
      setComentario(fala)
    }

    void falarComentarioPersona(fala, {
      humor: humorRef.current,
      signal: controlador.signal,
      contexto: {
        pagina: paginaAtualRef.current,
        indiceTrecho: indiceAtualRef.current + 1,
      },
      somenteCache,
      aoIniciar: () => {
        if (token === tokenComentarioIndependenteRef.current) {
          setComentario(fala)
        }
      },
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
    return true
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

  function salvarPreferenciasAtuais(
    vozAtual = voz,
    temaAtual = tema,
  ): void {
    try {
      const preferencias: Preferencias = {
        velocidade: velocidadeRef.current,
        humor: humorRef.current,
        voz: vozAtual,
      }
      localStorage.setItem(CHAVE_PREFERENCIAS, JSON.stringify(preferencias))
      localStorage.setItem(CHAVE_TEMA, temaAtual)
      setAvisoLocal('')
    } catch (erroLocal) {
      console.error('Não foi possível salvar as preferências locais:', erroLocal)
      setAvisoLocal('Não foi possível salvar as preferências neste navegador.')
    }
    if (usuario) {
      void workerRequest('/api/preferencias', {
        method: 'PUT',
        body: JSON.stringify({
          tema: temaParaApi(temaAtual),
          voz: vozAtual,
          velocidade: velocidadeRef.current,
          humor_persona: humorRef.current,
        }),
      }).catch((erroPreferencias: unknown) => {
        setAvisoLocal(
          erroPreferencias instanceof Error
            ? `Preferências locais salvas, mas não sincronizadas: ${erroPreferencias.message}`
            : 'Preferências locais salvas, mas não sincronizadas.',
        )
      })
    }
  }

  async function atualizarEstante(): Promise<void> {
    try {
      const resultado = await workerRequest<{ estante: ProgressoRemoto[] }>(
        '/api/estante',
      )
      setEstante(resultado.estante)
    } catch (erroEstante) {
      setAvisoLocal(
        erroEstante instanceof Error
          ? `Não foi possível carregar sua estante: ${erroEstante.message}`
          : 'Não foi possível carregar sua estante.',
      )
    }
  }

  function sincronizarProgressoRemoto(pagina: number): void {
    if (!usuario || !nomeDoArquivo || totalPaginasRef.current < 1) {
      return
    }
    void workerRequest('/api/estante', {
      method: 'PUT',
      body: JSON.stringify({
        titulo_pdf: nomeDoArquivo,
        pagina_atual: pagina,
        total_paginas: totalPaginasRef.current,
      }),
    })
      .then(() => atualizarEstante())
      .catch((erroSincronizacao: unknown) => {
        setAvisoLocal(
          erroSincronizacao instanceof Error
            ? `Não foi possível sincronizar o progresso: ${erroSincronizacao.message}`
            : 'Não foi possível sincronizar o progresso.',
        )
      })
  }

  async function enviarFormularioAuth(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setErro('')
    setFeedbackRecuperacaoSenha('')

    const nome = nomeAuth.trim()
    const email = emailAuth.trim()
    const cadastro = modoAuth === 'cadastro'
    const erroNome = cadastro ? validarNome(nome) : null
    const erroEmail = validarEmail(email)
    const erroSenha = cadastro
      ? validarSenhaCadastro(senhaAuth)
      : validarSenhaLogin(senhaAuth)
    if (erroNome || erroEmail || erroSenha) {
      setErro(erroNome ?? erroEmail ?? erroSenha ?? '')
      return
    }

    if (cadastro && !aceiteTermos) {
      setErro('Aceite os Termos de Uso e a Política de Privacidade para criar sua conta.')
      return
    }

    setCarregandoConta(true)
    try {
      const endpoint = cadastro ? '/auth/cadastro' : '/auth/login'
      const body =
        cadastro
          ? {
              nome,
              email,
              senha: senhaAuth,
              aceiteTermos,
            }
          : {
              email,
              senha: senhaAuth,
              manterConectado,
            }
      const resposta = await workerRequest<{ token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      salvarTokenSessao(resposta.token)
      const dados = await workerRequest<{
        usuario: Usuario
        preferencias: PreferenciasRemotas
      }>('/auth/me')
      setUsuario(dados.usuario)
      const velocidadeSalva = VELOCIDADES.find(
        (opcao) => opcao === dados.preferencias.velocidade,
      )
      if (velocidadeSalva) {
        setVelocidade(velocidadeSalva)
        velocidadeRef.current = velocidadeSalva
      }
      const humorSalvo = (
        ['mudo', 'leve', 'acida', 'semFiltro'] as const
      ).find((opcao) => opcao === dados.preferencias.humor_persona)
      if (humorSalvo) {
        setHumor(humorSalvo)
        humorRef.current = humorSalvo
      }
      if (vozDisponivel(dados.preferencias.voz)) {
        alterarVoz(dados.preferencias.voz)
      }
      const temaSalvo = temaParaAplicacao(dados.preferencias.tema)
      if (temaSalvo) {
        setTema(temaSalvo)
      }
      const resultado = await workerRequest<{ estante: ProgressoRemoto[] }>(
        '/api/estante',
      )
      setEstante(resultado.estante)
      setSenhaAuth('')
      setMostrarSenhaAuth(false)
      alterarModal(null)
      setErro('')
      setFeedbackRecuperacaoSenha('')
      setMensagem(
        cadastro
          ? 'Conta criada. Sua leitura agora pode continuar em qualquer página.'
          : 'Você entrou na sua conta.',
      )
    } catch (erroAuth) {
      setErro(
        erroAuth instanceof Error
          ? erroAuth.message
          : 'Não foi possível autenticar sua conta.',
      )
    } finally {
      setCarregandoConta(false)
    }
  }

  async function solicitarRedefinicaoSenha(
    evento: FormEvent<HTMLFormElement>,
  ) {
    evento.preventDefault()
    setErro('')
    setFeedbackRecuperacaoSenha('')

    const erroEmail = validarEmail(emailAuth)
    if (erroEmail) {
      setErro(erroEmail)
      return
    }

    setCarregandoConta(true)
    try {
      const resposta = await workerRequest<{ mensagem: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailAuth.trim() }),
        },
      )
      setFeedbackRecuperacaoSenha(resposta.mensagem)
    } catch {
      setErro('Não foi possível solicitar a redefinição. Tente novamente mais tarde.')
    } finally {
      setCarregandoConta(false)
    }
  }

  async function redefinirSenha(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    setErro('')
    setFeedbackRecuperacaoSenha('')

    const erroSenha = validarSenhaCadastro(novaSenha)
    if (erroSenha) {
      setErro(erroSenha)
      return
    }
    if (!resetToken) {
      setErro('Link de redefinição inválido ou expirado.')
      return
    }

    setCarregandoConta(true)
    try {
      await workerRequest<{ ok: boolean }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: resetToken,
          newPassword: novaSenha,
        }),
      })
      salvarTokenSessao(null)
      setResetToken('')
      setNovaSenha('')
      setSenhaAuth('')
      setMostrarSenhaAuth(false)
      setModoAuth('login')
      setEsqueciSenha(false)
      setFeedbackRecuperacaoSenha('Senha alterada. Entre com sua nova senha.')
      alterarModal('auth')
    } catch (erroReset) {
      setErro(
        erroReset instanceof WorkerApiError && erroReset.status === 400
          ? 'Link de redefinição inválido ou expirado.'
          : 'Não foi possível redefinir a senha. Tente novamente.',
      )
    } finally {
      setCarregandoConta(false)
    }
  }

  async function encerrarSessao(): Promise<void> {
    setCarregandoConta(true)
    try {
      await workerRequest('/auth/logout', { method: 'POST' })
    } catch (erroLogout) {
      setAvisoLocal(
        erroLogout instanceof Error
          ? `Sessão removida deste navegador; o servidor respondeu: ${erroLogout.message}`
          : 'Sessão removida deste navegador.',
      )
    } finally {
      salvarTokenSessao(null)
      setUsuario(null)
      setEstante([])
      alterarModal(null)
      setCarregandoConta(false)
    }
  }

  async function excluirConta(): Promise<void> {
    if (!window.confirm('Excluir sua conta e os dados salvos na estante?')) {
      return
    }
    setCarregandoConta(true)
    try {
      await workerRequest('/auth/conta', { method: 'DELETE' })
      salvarTokenSessao(null)
      setUsuario(null)
      setEstante([])
      alterarModal(null)
      setMensagem('Conta e dados associados excluídos.')
    } catch (erroExclusao) {
      setAvisoLocal(
        erroExclusao instanceof Error
          ? `Não foi possível excluir a conta: ${erroExclusao.message}`
          : 'Não foi possível excluir a conta.',
      )
    } finally {
      setCarregandoConta(false)
    }
  }

  async function salvarConfiguracoes(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    try {
      salvarChaveGemini(chaveGemini.trim())
      setChaveGemini(chaveGemini.trim())
      localStorage.setItem(CHAVE_TEMA, tema)
      localStorage.setItem(
        CHAVE_PREFERENCIAS,
        JSON.stringify({
          velocidade: velocidadeRef.current,
          humor: humorRef.current,
          voz,
        } satisfies Preferencias),
      )
      if (usuario) {
        await workerRequest('/api/preferencias', {
          method: 'PUT',
          body: JSON.stringify({
            tema: temaParaApi(tema),
            voz,
            velocidade: velocidadeRef.current,
            humor_persona: humorRef.current,
          }),
        })
      }
      alterarModal(null)
      setAvisoLocal('')
      setMensagem('')
    } catch (erroConfiguracoes) {
      setAvisoLocal(
        erroConfiguracoes instanceof Error
          ? `Não foi possível salvar as configurações: ${erroConfiguracoes.message}`
          : 'Não foi possível salvar as configurações.',
      )
    }
  }

  async function limparCaches(): Promise<void> {
    try {
      await limparCacheLocalTts()
      limparCacheComentarios()
      setMensagem('Cache local de áudio e comentários limpo.')
    } catch (erroCache) {
      setAvisoLocal(
        erroCache instanceof Error
          ? erroCache.message
          : 'Não foi possível limpar o cache local.',
      )
    }
  }

  function retomarPdf(titulo: string): void {
    retomarTituloRef.current = titulo
    campoPdfRef.current?.click()
  }

  function dispararPersona(
    gatilho: GatilhoFala,
    contexto: ContextoFala = {},
    opcoes: OpcoesDisparoPersona = {},
  ): boolean {
    return dispararComentarioIndependente(gatilho, contexto, opcoes)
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
      funcaoDispararPersonaRef.current('sessaoLonga')
    }, Math.max(TEMPO_SESSAO_LONGA_MS - decorrido, 0))
  }

  function avancarAposTrecho(indice: number): void {
    const proximo = indice + 1
    if (proximo < trechosRef.current.length) {
      atualizarIndice(proximo)
      funcaoFalarTrechoRef.current(proximo)
    } else if (paginaAtualRef.current < totalPaginasRef.current) {
      if (!usuario) {
        atualizarEstado('pausado')
        inicioContinuidadeRef.current = null
        paginaPendenteAuthRef.current = paginaAtualRef.current + 1
        setMensagem('Crie uma conta gratuita para continuar a leitura.')
        setModoAuth('cadastro')
        alterarModal('auth')
        return
      }
      salvarProgresso(paginaAtualRef.current, indice)
      paginaRestauradaRef.current = paginaAtualRef.current + 1
      indiceRestauradoRef.current = 0
      lerAposCarregarPaginaRef.current = true
      ultimaPaginaAnteriorRef.current = false
      paginaAtualRef.current += 1
      setPaginaAtual(paginaAtualRef.current)
      sincronizarProgressoRemoto(paginaAtualRef.current)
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
    retryAudioRef.current = null
    const bloco = criarBlocoLeitura(trechosRef.current, indice)
    if (bloco === null) {
      setIsLoadingAudio(false)
      atualizarEstado('pausado')
      return
    }
    const token = ++tokenUtteranceRef.current
    const paginaSolicitada = paginaAtualRef.current
    const controlador = new AbortController()
    controladorTtsRef.current = controlador
    leituraTtsEmAndamentoRef.current = true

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
        leituraTtsEmAndamentoRef.current = false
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
        avancarAposTrecho(ultimoIndice)
      })
      .catch((erroAudio: unknown) => {
        if (token !== tokenUtteranceRef.current) {
          return
        }
        controladorTtsRef.current = null
        leituraTtsEmAndamentoRef.current = false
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
          pagina: paginaSolicitada,
          indice,
        }
      })
      .finally(() => {
        if (token === tokenUtteranceRef.current) {
          leituraTtsEmAndamentoRef.current = false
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
    atualizarIndice(tentativa.indice)
    atualizarEstado('lendo')
    iniciarBlocoTts(tentativa.indice)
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
    cancelarComentarioLivro()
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

    funcaoFalarTrechoRef.current(indiceSeguro)
    dispararComentarioIndependente('inicioLeitura', {}, {
      ignorarLimites: true,
      somenteCache: true,
    })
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
      artist: 'Lector — Leitura em voz alta, com personalidade.',
      album: `Página ${paginaAtual} de ${totalPaginas}`,
    })
    mediaSession.playbackState =
      estadoLeitura === 'lendo' && !isLoadingAudio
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

      if (
        numero === totalPaginasRef.current &&
        !ultimaPaginaComentadaRef.current
      ) {
        ultimaPaginaComentadaRef.current = true
        funcaoDispararPersonaRef.current('ultimaPagina')
      }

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
        window.setTimeout(() => funcaoIniciarLeituraRef.current(indice), 0)
      } else if (encontrados.length === 0) {
        lerAposCarregarPaginaRef.current = false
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
    if (numero > 1 && !usuario) {
      paginaPendenteAuthRef.current = numero
      setMensagem('Crie uma conta gratuita para continuar a leitura.')
      setModoAuth('cadastro')
      alterarModal('auth')
      return
    }
    cancelarComentarioIndependente()
    cancelarComentarioLivro()
    invalidarFalaAtual()
    retryAudioRef.current = null
    setErroAudioNeural('')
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
    sincronizarProgressoRemoto(numero)
  }

  useEffect(() => {
    funcaoAlterarPaginaRef.current = alterarPagina
  })

  useEffect(() => {
    if (usuario && paginaPendenteAuthRef.current !== null) {
      const paginaPendente = paginaPendenteAuthRef.current
      paginaPendenteAuthRef.current = null
      funcaoAlterarPaginaRef.current(paginaPendente)
    } else if (
      !usuario &&
      documentoRef.current !== null &&
      paginaAtualRef.current > 1
    ) {
      funcaoAlterarPaginaRef.current(1)
    }
  }, [usuario])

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
    const requisicaoLeituraAtiva = leituraTtsEmAndamentoRef.current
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
    if (!requisicaoLeituraAtiva) {
      dispararComentarioIndependente(
        gatilhoPausa,
        {},
        { ignorarLimites: true },
      )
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
      registrarPulo()
      alterarPagina(paginaAtualRef.current + 1, true)
    } else if (direcao < 0 && paginaAtualRef.current > 1) {
      registrarRepeticao(0)
      ultimaPaginaAnteriorRef.current = true
      alterarPagina(paginaAtualRef.current - 1, true)
    }
  }

  async function aoEscolherArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0]
    evento.target.value = ''
    if (!arquivo) {
      retomarTituloRef.current = null
      return
    }

    const selecaoAtual = ++selecaoArquivoRef.current
    setCarregando(false)
    setErro('')
    setMensagem('')
    setNomeDoArquivo('')
    setComentario('')
    cancelarComentarioLivro()
    setDocumento(null)
    setTrechos([])
    trechosRef.current = []
    documentoRef.current = null
    cancelarComentarioIndependente()
    invalidarFalaAtual()
    atualizarEstado('parado')
    resetarSessaoPersona()
    ultimaPaginaComentadaRef.current = false
    inicioLeituraRef.current = null
    inicioContinuidadeRef.current = null
    sessaoLongaDisparadaRef.current = false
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

      const progressoDaEstante = usuario
        ? estante.find((registro) => registro.titulo_pdf === arquivo.name)
        : undefined
      const progressoSolicitado =
        retomarTituloRef.current === arquivo.name ? progressoDaEstante : undefined
      retomarTituloRef.current = null
      const pagina = usuario
        ? Math.max(
            1,
            Math.min(
              progressoSolicitado?.pagina_atual ??
                progressoDaEstante?.pagina_atual ??
                progresso?.pagina ??
                1,
              carregado.numPages,
            ),
          )
        : 1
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
          dispararPersona('retomadaAtrasada', { dias }, { somenteCache: true })
        }
        if (!usuario && (progresso?.pagina ?? 1) > 1) {
          setMensagem('Visitantes podem testar a leitura na página 1.')
        }
      }
      if (carregado.numPages > 200) {
        dispararPersona(
          'livroGrande',
          { paginas: carregado.numPages },
          { somenteCache: true },
        )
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
    atualizarVelocidadeAudio(selecionada)
    salvarPreferenciasAtuais()

    const estavaLendo = estadoLeituraRef.current === 'lendo'
    if (selecionada >= 1.75 && !estavaLendo) {
      if (
        dispararPersona(
          'velocidadeAlta',
          { velocidade: selecionada },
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
    if (usuario) {
      salvarPreferenciasAtuais(voz, proximoTema)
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
    if (novoHumor === undefined || novoHumor === humorRef.current) {
      return
    }
    setHumor(novoHumor)
    humorRef.current = novoHumor
    salvarPreferenciasAtuais()
    cancelarComentarioLivro()
    cancelarComentarioIndependente()
    if (novoHumor === 'mudo') {
      return
    }
    dispararComentarioIndependente('humorMudou', { humor: novoHumor })
  }

  useEffect(() => {
    return () => {
      tokenUtteranceRef.current += 1
      controladorTtsRef.current?.abort()
      tokenComentarioIndependenteRef.current += 1
      controladorComentarioIndependenteRef.current?.abort()
      tokenComentarioLivroRef.current += 1
      controladorComentarioLivroRef.current?.abort()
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
          <svg width="44" height="36" viewBox="0 0 44 36" fill="none" aria-hidden="true">
            <path
              d="M22 10.5C18.5 7.4 13.5 6.4 8.5 7.2V25.5C13.5 24.8 18.5 25.8 22 28.8C25.5 25.8 30.5 24.8 35.5 25.5V7.2C30.5 6.4 25.5 7.4 22 10.5ZM22 10.5V28.8"
              stroke="#1A2238"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M8.5 10.2H5.5V28.2C11.5 27.4 17.5 28.2 22 31.2C26.5 28.2 32.5 27.4 38.5 28.2V10.2H35.5"
              stroke="#1A2238"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M3 19.2C6.5 19.2 8.2 14.5 12 16.5C15.8 18.5 17 24.8 21.5 20.5C25.5 16.7 27.5 11.8 31.5 14.5C35.2 17 37.5 19.5 41 19"
              stroke="#E86A4A"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <div className="app-brand-copy">
          <h1>Lector</h1>
          <p aria-live={documento ? 'polite' : undefined}>
            {documento
              ? `Pág. ${paginaAtual} de ${totalPaginas} • ${nomeDoArquivo}`
              : 'Leitor de PDF & Voz'}
          </p>
          <input
            id="campo-pdf"
            ref={campoPdfRef}
            className="visually-hidden"
            type="file"
            accept="application/pdf,.pdf"
            aria-label="Abrir arquivo PDF local"
            tabIndex={-1}
            onChange={(evento) => void aoEscolherArquivo(evento)}
          />
        </div>
        <button
          type="button"
          className="header-action"
          onClick={() => alterarModal('settings')}
        >
          Configurações
        </button>
        <button
          type="button"
          className="header-account"
          onClick={() => {
            setModoAuth('login')
            alterarModal(usuario ? 'settings' : 'auth')
          }}
        >
          {usuario ? usuario.nome : 'Entrar'}
        </button>
      </header>

      <main
        id="conteudo"
        className={documento ? 'app-main app-main-reader' : 'app-main'}
        tabIndex={-1}
      >
        {!documento && !carregando && (
          <section className="dashboard" aria-labelledby="titulo-estante">
            <div className="dashboard-heading">
              <div>
                <p className="eyebrow">LEITURA EM VOZ ALTA, COM PERSONALIDADE.</p>
                <h2 id="titulo-estante">Sua estante</h2>
              </div>
              {estante.length > 0 && (
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => campoPdfRef.current?.click()}
                >
                  + Abrir PDF
                </button>
              )}
            </div>

            {!appInstalado && (eventoInstalacao !== null || suporteInstalacaoIos) && (
              <div className="install-prompt">
                <button
                  type="button"
                  className="control-button"
                  onClick={() => void instalarApp()}
                >
                  Instalar app
                </button>
                {mostrarDicaInstalacaoIos &&
                  suporteInstalacaoIos &&
                  eventoInstalacao === null && (
                    <p className="field-note" role="status">
                      No iPhone, toque em Compartilhar &gt; Adicionar à Tela de Início.
                    </p>
                  )}
              </div>
            )}

            {estante.length > 0 && (
              <article className="continue-card">
                <div className="continue-copy">
                  <span className="eyebrow">CONTINUAR LENDO</span>
                  <h3>{estante[0]?.titulo_pdf}</h3>
                  <p>
                    Página {estante[0]?.pagina_atual} de {estante[0]?.total_paginas}
                  </p>
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label="Progresso da leitura"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(
                      ((estante[0]?.pagina_atual ?? 0) /
                        Math.max(estante[0]?.total_paginas ?? 1, 1)) *
                        100,
                    )}
                  >
                    <span
                      style={{
                        width: `${Math.min(
                          100,
                          ((estante[0]?.pagina_atual ?? 0) /
                            Math.max(estante[0]?.total_paginas ?? 1, 1)) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="primary-button"
                  aria-label={
                    estante[0]
                      ? `Retomar leitura de ${estante[0].titulo_pdf}`
                      : 'Retomar leitura'
                  }
                  onClick={() => {
                    if (estante[0]) retomarPdf(estante[0].titulo_pdf)
                  }}
                >
                  Retomar leitura
                </button>
              </article>
            )}

            <div className="shelf-heading">
              <h3>Recentes</h3>
              {!usuario && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setModoAuth('cadastro')
                    alterarModal('auth')
                  }}
                >
                  Crie uma conta grátis para salvar seu progresso
                </button>
              )}
            </div>
            {estante.length > 0 ? (
              <ul className="recent-list">
                {estante.map((item) => (
                  <li key={`${item.titulo_pdf}-${item.atualizado_em}`}>
                    <span className="book-glyph" aria-hidden="true">▤</span>
                    <div>
                      <strong>{item.titulo_pdf}</strong>
                      <span>
                        Página {item.pagina_atual} de {item.total_paginas}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="control-button"
                      aria-label={`Retomar ${item.titulo_pdf}`}
                      onClick={() => retomarPdf(item.titulo_pdf)}
                    >
                      Retomar
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="empty-shelf">
                <span aria-hidden="true">▤</span>
                <h3>Seu próximo livro começa aqui</h3>
                <p>
                  Abra um PDF para testar a leitura em voz alta e os comentários
                  da persona.
                </p>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => campoPdfRef.current?.click()}
                >
                  + Abrir PDF
                </button>
              </div>
            )}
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
              <div
                className="reader-pagination"
                role="group"
                aria-label="Navegação por páginas"
              >
                <button
                  type="button"
                  className="reader-page-button"
                  aria-label="Página anterior"
                  disabled={paginaAtual <= 1}
                  onClick={() => alterarPagina(paginaAtual - 1)}
                >
                  ←
                </button>
                <span aria-live="polite">
                  Página {paginaAtual} de {totalPaginas}
                  {quantidadeTrechos > 0 && (
                    <> · Trecho {indiceAtual + 1} de {quantidadeTrechos}</>
                  )}
                </span>
                <button
                  type="button"
                  className="reader-page-button"
                  aria-label="Próxima página"
                  disabled={paginaAtual >= totalPaginas}
                  onClick={() => alterarPagina(paginaAtual + 1)}
                >
                  →
                </button>
              </div>
              <button
                type="button"
                className="reader-open-button"
                onClick={() => campoPdfRef.current?.click()}
              >
                Abrir outro PDF
              </button>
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
            <span className="persona-label">
              Lector <span aria-hidden="true">•</span>{' '}
              {humor === 'acida'
                ? 'Ácida'
                : humor === 'semFiltro'
                  ? 'Sem filtro'
                  : 'Leve'}
            </span>
            <p>{comentario}</p>
            <footer className="persona-audio-note">
              <svg
                width="22"
                height="16"
                viewBox="0 0 22 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M1 8h2l2-5 3 10 3-8 2 6 2-3h2l2 2 2-2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Nota em voz alta</span>
            </footer>
          </aside>
        )}
      </main>

      {documento && (
        <nav className="player-bar" aria-label="Controles do leitor">
          <label className="speed-control">
            <span className="visually-hidden">Velocidade da leitura</span>
            <select
              value={velocidade}
              aria-label="Velocidade da leitura"
              onChange={(evento) => alterarVelocidade(evento.target.value)}
            >
              {VELOCIDADES.map((opcao) => (
                <option key={opcao} value={opcao}>
                  {opcao === 1
                    ? '1.0x'
                    : `${opcao.toLocaleString('pt-BR')}x`}
                </option>
              ))}
            </select>
          </label>

          <div className="dock-center" role="group" aria-label="Controles de reprodução">
            <button
              type="button"
              className="dock-skip"
              aria-label="Trecho anterior"
              title="Trecho anterior"
              disabled={paginaAtual === 1 && indiceAtual === 0}
              onClick={() => mudarTrecho(-1)}
            >
              <span aria-hidden="true">‹</span>
            </button>
            <button
              type="button"
              className="play-control"
              aria-label={estadoLeitura === 'lendo' ? 'Pausar leitura' : 'Reproduzir leitura'}
              aria-pressed={estadoLeitura === 'lendo'}
              disabled={trechos.length === 0 || carregando}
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
            <button
              type="button"
              className="dock-skip"
              aria-label="Próximo trecho"
              title="Próximo trecho"
              disabled={
                paginaAtual === totalPaginas &&
                indiceAtual >= Math.max(quantidadeTrechos - 1, 0)
              }
              onClick={() => mudarTrecho(1)}
            >
              <span aria-hidden="true">›</span>
            </button>
          </div>

          <button
            type="button"
            className="dock-comment"
            aria-label={
              comentarioLivroEmAndamento
                ? 'Gerando e reproduzindo comentário'
                : 'Comentar o conteúdo da página atual'
            }
            aria-busy={comentarioLivroEmAndamento}
            disabled={
              quantidadeTrechos === 0 ||
              temTextoSelecionavel === false ||
              humor === 'mudo' ||
              estadoLeitura === 'lendo' ||
              comentarioLivroEmAndamento
            }
            onClick={() => void comentarPaginaAtual()}
          >
            {comentarioLivroEmAndamento ? 'Comentando…' : 'Comentar'}
          </button>

          <span className="visually-hidden" role="status" aria-live="polite">
            {isLoadingAudio
              ? 'Carregando áudio'
              : estadoLeitura === 'lendo'
                ? 'Reproduzindo leitura'
                : estadoLeitura === 'pausado'
                  ? 'Leitura pausada'
                  : 'Leitura pronta'}
          </span>
        </nav>
      )}

      {modal !== null && (
        <div className="modal-backdrop">
          <section
            className="app-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-titulo"
            onKeyDown={(evento) => {
              if (evento.key === 'Escape') {
                evento.preventDefault()
                fecharModal()
                return
              }
              if (evento.key !== 'Tab') return
              const focaveis = Array.from(
                evento.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
                ),
              )
              const primeiro = focaveis[0]
              const ultimo = focaveis[focaveis.length - 1]
              if (evento.shiftKey && document.activeElement === primeiro) {
                evento.preventDefault()
                ultimo?.focus()
              } else if (!evento.shiftKey && document.activeElement === ultimo) {
                evento.preventDefault()
                primeiro?.focus()
              }
            }}
          >
            <button
              type="button"
              className="modal-close"
              autoFocus
              aria-label="Fechar janela"
              onClick={fecharModal}
            >
              ×
            </button>

            {modal === 'auth' && (
              <>
                <p className="eyebrow">LECTOR</p>
                <h2 id="modal-titulo">
                  {esqueciSenha
                    ? 'Recuperar senha'
                    : modoAuth === 'cadastro'
                      ? 'Continue sua leitura'
                      : 'Acesse sua conta'}
                </h2>
                <p className="modal-intro">
                  {esqueciSenha
                    ? 'Informe o e-mail da sua conta. Se ela existir, enviaremos um link para criar uma nova senha.'
                    : modoAuth === 'cadastro'
                      ? 'É grátis. Crie uma conta para ler todas as páginas e retomar seus PDFs.'
                      : 'Entre para acessar sua estante e continuar lendo.'}
                </p>
                {erro && <p className="notice notice-error" role="alert">{erro}</p>}
                <form
                  className="modal-form"
                  noValidate
                  onSubmit={(evento) => {
                    if (esqueciSenha) {
                      void solicitarRedefinicaoSenha(evento)
                    } else {
                      void enviarFormularioAuth(evento)
                    }
                  }}
                >
                  {!esqueciSenha && modoAuth === 'cadastro' && (
                    <label>
                      Nome
                      <input
                        type="text"
                        autoComplete="name"
                        autoFocus
                        maxLength={100}
                        required
                        value={nomeAuth}
                        onChange={(evento) => {
                          setNomeAuth(evento.target.value)
                          setErro('')
                        }}
                      />
                    </label>
                  )}
                  <label>
                    E-mail
                    <input
                      type="email"
                      autoComplete="email"
                      autoFocus={esqueciSenha || modoAuth === 'login'}
                      maxLength={254}
                      required
                      value={emailAuth}
                      onChange={(evento) => {
                        setEmailAuth(evento.target.value)
                        setErro('')
                        setFeedbackRecuperacaoSenha('')
                      }}
                    />
                  </label>
                  {!esqueciSenha && (
                    <div className="auth-password-field">
                      <label htmlFor="auth-password">Senha</label>
                      <div className="password-input-wrap">
                        <input
                          id="auth-password"
                          type={mostrarSenhaAuth ? 'text' : 'password'}
                          autoComplete={
                            modoAuth === 'cadastro'
                              ? 'new-password'
                              : 'current-password'
                          }
                          minLength={modoAuth === 'cadastro' ? 8 : 1}
                          maxLength={256}
                          required
                          value={senhaAuth}
                          onChange={(evento) => {
                            setSenhaAuth(evento.target.value)
                            setErro('')
                          }}
                        />
                        <button
                          type="button"
                          className="password-toggle"
                          aria-label={mostrarSenhaAuth ? 'Ocultar senha' : 'Mostrar senha'}
                          aria-pressed={mostrarSenhaAuth}
                          onClick={() => setMostrarSenhaAuth((visivel) => !visivel)}
                        >
                          {mostrarSenhaAuth ? 'Ocultar' : 'Mostrar'}
                        </button>
                      </div>
                      {modoAuth === 'cadastro' && (
                        <p className="field-note password-hint">
                          Mínimo de 8 caracteres (máximo de 256).
                        </p>
                      )}
                    </div>
                  )}
                  {modoAuth === 'login' && !esqueciSenha && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setErro('')
                        setFeedbackRecuperacaoSenha('')
                        setSenhaAuth('')
                        setEsqueciSenha(true)
                      }}
                    >
                      Esqueci minha senha
                    </button>
                  )}
                  {feedbackRecuperacaoSenha && (
                    <p className="notice auth-feedback" role="status">
                      {feedbackRecuperacaoSenha}
                    </p>
                  )}
                  {modoAuth === 'login' && !esqueciSenha && (
                    <label className="terms-check">
                      <input
                        type="checkbox"
                        checked={manterConectado}
                        onChange={(evento) =>
                          setManterConectado(evento.target.checked)
                        }
                      />
                      <span>Me manter logado</span>
                    </label>
                  )}
                  {modoAuth === 'cadastro' && (
                    <label className="terms-check">
                      <input
                        type="checkbox"
                        required
                        checked={aceiteTermos}
                        onChange={(evento) => {
                          setAceiteTermos(evento.target.checked)
                          setErro('')
                        }}
                      />
                      <span>
                        Aceito os{' '}
                        <button
                          type="button"
                          className="inline-link"
                          onClick={(evento) => {
                            evento.preventDefault()
                            evento.stopPropagation()
                            abrirTermos()
                          }}
                        >
                          Termos de Uso
                        </button>{' '}
                        e a{' '}
                        <button
                          type="button"
                          className="inline-link"
                          onClick={(evento) => {
                            evento.preventDefault()
                            evento.stopPropagation()
                            abrirTermos()
                          }}
                        >
                          Política de Privacidade
                        </button>
                      </span>
                    </label>
                  )}
                  <button
                    type="submit"
                    className="primary-button modal-submit"
                    disabled={carregandoConta}
                    aria-busy={carregandoConta}
                  >
                    {carregandoConta
                      ? 'Aguarde…'
                      : esqueciSenha
                        ? 'Enviar link de redefinição'
                        : modoAuth === 'cadastro'
                          ? 'Criar conta grátis'
                          : 'Entrar'}
                  </button>
                </form>
                {esqueciSenha ? (
                  <p className="auth-switch">
                    <button
                      type="button"
                      className="text-button"
                      disabled={carregandoConta}
                      onClick={() => {
                        setErro('')
                        setFeedbackRecuperacaoSenha('')
                        setEsqueciSenha(false)
                      }}
                    >
                      Voltar para entrar
                    </button>
                  </p>
                ) : (
                  <p className="auth-switch">
                    {modoAuth === 'cadastro' ? 'Já tem uma conta?' : 'Ainda não tem conta?'}{' '}
                    <button
                      type="button"
                      className="text-button"
                      disabled={carregandoConta}
                      onClick={() => {
                        setErro('')
                        setMostrarSenhaAuth(false)
                        setFeedbackRecuperacaoSenha('')
                        setModoAuth(modoAuth === 'cadastro' ? 'login' : 'cadastro')
                      }}
                    >
                      {modoAuth === 'cadastro' ? 'Entrar' : 'Criar conta grátis'}
                    </button>
                  </p>
                )}
              </>
            )}

            {modal === 'reset' && (
              <>
                <p className="eyebrow">LECTOR</p>
                <h2 id="modal-titulo">Criar nova senha</h2>
                <p className="modal-intro">
                  Escolha uma senha segura para voltar a acessar sua conta.
                </p>
                {erro && <p className="notice notice-error" role="alert">{erro}</p>}
                <form
                  className="modal-form"
                  noValidate
                  onSubmit={(evento) => void redefinirSenha(evento)}
                >
                  <div className="auth-password-field">
                    <label htmlFor="reset-new-password">Nova senha</label>
                    <div className="password-input-wrap">
                      <input
                        id="reset-new-password"
                        type={mostrarSenhaAuth ? 'text' : 'password'}
                        autoComplete="new-password"
                        minLength={8}
                        maxLength={256}
                        required
                        value={novaSenha}
                        onChange={(evento) => {
                          setNovaSenha(evento.target.value)
                          setErro('')
                        }}
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        aria-label={mostrarSenhaAuth ? 'Ocultar senha' : 'Mostrar senha'}
                        aria-pressed={mostrarSenhaAuth}
                        onClick={() => setMostrarSenhaAuth((visivel) => !visivel)}
                      >
                        {mostrarSenhaAuth ? 'Ocultar' : 'Mostrar'}
                      </button>
                    </div>
                    <p className="field-note password-hint">
                      A senha deve ter de 8 a 256 caracteres.
                    </p>
                  </div>
                  <button
                    type="submit"
                    className="primary-button modal-submit"
                    disabled={carregandoConta}
                    aria-busy={carregandoConta}
                  >
                    {carregandoConta ? 'Aguarde…' : 'Salvar nova senha'}
                  </button>
                </form>
              </>
            )}

            {modal === 'terms' && (
              <div className="terms-content">
                <p className="eyebrow">INFORMAÇÕES IMPORTANTES</p>
                <h2 id="modal-titulo">Termos de Uso e Privacidade</h2>
                <div
                  className="terms-scroll"
                  ref={termosScrollRef}
                  role="region"
                  aria-label="Termos de Uso e Política de Privacidade"
                  tabIndex={0}
                  onScroll={(evento) => {
                    const el = evento.currentTarget
                    const chegouAoFim =
                      el.scrollTop + el.clientHeight >= el.scrollHeight - 16
                    if (chegouAoFim) setTermosLidos(true)
                  }}
                >
                  <h3>1. Objeto e Funcionamento</h3>
                  <p>
                    O Lector é uma ferramenta de leitura em voz alta de arquivos PDF
                    com comentários de persona. O modo visitante permite testar a
                    leitura na primeira página; a partir da segunda página, é
                    necessário criar uma conta gratuita.
                  </p>
                  <h3>2. Processamento Local dos PDFs</h3>
                  <p>
                    Os arquivos PDF abertos pelo usuário são processados localmente
                    no navegador ou dispositivo e não são enviados nem armazenados
                    nos servidores do Lector.
                  </p>
                  <h3>3. Inteligência Artificial e Áudio (Google Gemini)</h3>
                  <p>
                    Para gerar áudio (TTS) e comentários da persona, apenas os
                    trechos de texto solicitados são enviados à API do Google Gemini
                    por meio do backend do Lector.
                  </p>
                  <h3>4. Dados Coletados e Segurança (LGPD)</h3>
                  <p>
                    Para o cadastro são solicitados apenas nome, e-mail e senha. A
                    senha é armazenada com hash PBKDF2/SHA-256 e salt, nunca em texto
                    puro. Os tokens de sessão também são armazenados como hash no
                    banco D1 (<code>lector-db</code>). Preferências de leitura e
                    progresso da estante ficam associados à conta.
                  </p>
                  <h3>5. Direitos do Usuário e Exclusão</h3>
                  <p>
                    Em conformidade com a LGPD (Lei nº 13.709/2018) e o Marco Civil
                    da Internet (Lei nº 12.965/2014), o usuário pode encerrar sua
                    sessão ou excluir sua conta e todos os dados vinculados
                    (sessões, preferências e estante) diretamente nas Configurações.
                  </p>
                  <h3>6. Responsabilidade e Conteúdo</h3>
                  <p>
                    O usuário é integralmente responsável pelos documentos que abre
                    e garante ter direitos de uso sobre eles. Recomenda-se não
                    submeter documentos com dados pessoais sensíveis para geração de
                    áudio ou comentários.
                  </p>
                  <h3>7. Alterações</h3>
                  <p>
                    Estes termos podem ser atualizados para refletir melhorias
                    técnicas ou legais do serviço.
                  </p>
                </div>
                {!termosLidos && (
                  <p className="terms-notice" role="status">
                    Role até o final do texto para liberar a confirmação.
                  </p>
                )}
                <button
                  type="button"
                  className="primary-button modal-submit"
                  disabled={!termosLidos}
                  onClick={() => {
                    setAceiteTermos(true)
                    alterarModal(modalAnterior)
                  }}
                >
                  {termosLidos
                    ? 'Li e aceito os Termos'
                    : 'Role até o final para confirmar'}
                </button>
              </div>
            )}

            {modal === 'settings' && (
              <>
                <p className="eyebrow">PERSONALIZE SUA LEITURA</p>
                <h2 id="modal-titulo">Configurações</h2>
                <form className="modal-form settings-form" onSubmit={(evento) => void salvarConfiguracoes(evento)}>
                  <section className="settings-section">
                    <h3>Conta</h3>
                    {usuario ? (
                      <>
                        <p className="account-details">
                          <strong>{usuario.nome}</strong>
                          <span>{usuario.email}</span>
                        </p>
                        <div className="account-actions">
                          <button
                            type="button"
                            className="control-button"
                            disabled={carregandoConta}
                            onClick={() => void encerrarSessao()}
                          >
                            Sair da conta
                          </button>
                          <button
                            type="button"
                            className="danger-button"
                            disabled={carregandoConta}
                            onClick={() => void excluirConta()}
                          >
                            Excluir conta e dados
                          </button>
                        </div>
                      </>
                    ) : (
                      <div>
                        <p>Entre para salvar seu progresso e acessar sua estante.</p>
                        <button
                          type="button"
                          className="control-button"
                          onClick={() => {
                            setModoAuth('login')
                            alterarModal('auth')
                          }}
                        >
                          Entrar ou criar conta
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="settings-section">
                    <h3>Leitura</h3>
                    <label>
                      Tema
                      <select
                        value={tema}
                        onChange={(evento) => {
                          const selecionado: Tema =
                            evento.target.value === 'escuro' ? 'escuro' : 'claro'
                          if (selecionado !== tema) alternarTema()
                        }}
                      >
                        <option value="claro">Papel</option>
                        <option value="escuro">Noturno</option>
                      </select>
                    </label>
                    <label>
                      Voz
                      <select
                        value={voz}
                        onChange={(evento) => {
                          const selecionada = evento.target.value
                          alterarVoz(selecionada)
                          definirVozTts(selecionada)
                          salvarPreferenciasAtuais(selecionada)
                        }}
                      >
                        {VOZES_DISPONIVEIS.map((opcao) => (
                          <option key={opcao} value={opcao}>{opcao}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="control-button"
                      onClick={reproduzirAmostra}
                    >
                      {amostraTocando ? 'Parar amostra' : 'Ouvir amostra'}
                    </button>
                    <label>
                      Velocidade
                      <select
                        value={velocidade}
                        onChange={(evento) => alterarVelocidade(evento.target.value)}
                      >
                        {VELOCIDADES.map((opcao) => (
                          <option key={opcao} value={opcao}>
                            {opcao.toLocaleString('pt-BR')}x
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Humor da persona
                      <select
                        value={humor}
                        onChange={(evento) => alterarHumor(evento.target.value)}
                      >
                        <option value="mudo">Mudo</option>
                        <option value="leve">Leve</option>
                        <option value="acida">Ácida</option>
                        <option value="semFiltro">Sem filtro</option>
                      </select>
                    </label>
                  </section>

                  <div className="settings-footer">
                    <button
                      type="button"
                      className="text-button"
                      onClick={abrirTermos}
                    >
                      Ver Termos de Uso
                    </button>
                    <button
                      type="button"
                      className="control-button"
                      onClick={() => void limparCaches()}
                    >
                      Limpar cache local
                    </button>
                    <button type="submit" className="primary-button">
                      Salvar configurações
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </>
  )
}

export default App
