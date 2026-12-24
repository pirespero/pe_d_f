import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { agruparItensEmTrechos } from '../services/textProcessing'
import type { TrechoPdf } from '../services/textProcessing'

interface PdfPageProps {
  documento: PDFDocumentProxy
  numero: number
  indiceAtivo: number
  aoCarregar: (numero: number, trechos: TrechoPdf[]) => void
  aoSelecionar: (indice: number) => void
  aoFalhar: (mensagem: string) => void
}

function PdfPage({
  documento,
  numero,
  indiceAtivo,
  aoCarregar,
  aoSelecionar,
  aoFalhar,
}: PdfPageProps) {
  const contenedorRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const destaqueRef = useRef<HTMLButtonElement>(null)
  const [larguraDisponivel, setLarguraDisponivel] = useState(0)
  const [dimensoes, setDimensoes] = useState({ largura: 0, altura: 0 })
  const [carregando, setCarregando] = useState(true)
  const [trechos, setTrechos] = useState<TrechoPdf[]>([])

  useEffect(() => {
    const contenedor = contenedorRef.current
    if (contenedor === null) {
      return
    }

    const observador = new ResizeObserver((entradas) => {
      const entrada = entradas[0]
      if (entrada !== undefined) {
        setLarguraDisponivel(entrada.contentRect.width)
      }
    })
    observador.observe(contenedor)
    return () => observador.disconnect()
  }, [])

  useEffect(() => {
    if (indiceAtivo < 0 || indiceAtivo >= trechos.length) {
      return
    }
    destaqueRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    })
  }, [indiceAtivo, trechos])

  useEffect(() => {
    if (larguraDisponivel <= 0) {
      return
    }

    let cancelado = false
    let tarefaRenderizacao: ReturnType<PDFPageProxy['render']> | undefined
    async function renderizarPagina(): Promise<void> {
      try {
        const pagina = await documento.getPage(numero)
        if (cancelado) {
          return
        }

        const viewportBase = pagina.getViewport({ scale: 1 })
        const escalaCss = Math.min(1, larguraDisponivel / viewportBase.width)
        const viewportCss = pagina.getViewport({ scale: escalaCss })
        const outputScale = window.devicePixelRatio || 1
        const canvas = canvasRef.current
        const contexto = canvas?.getContext('2d', { alpha: false })
        if (
          canvas === null ||
          canvas === undefined ||
          contexto === null ||
          contexto === undefined
        ) {
          throw new Error('Não foi possível preparar a área de desenho do PDF.')
        }

        canvas.width = Math.ceil(viewportCss.width * outputScale)
        canvas.height = Math.ceil(viewportCss.height * outputScale)
        canvas.style.width = `${viewportCss.width}px`
        canvas.style.height = `${viewportCss.height}px`
        setDimensoes({
          largura: viewportCss.width,
          altura: viewportCss.height,
        })

        tarefaRenderizacao = pagina.render({
          canvas,
          canvasContext: contexto,
          viewport: viewportCss,
          transform:
            outputScale !== 1
              ? [outputScale, 0, 0, outputScale, 0, 0]
              : undefined,
        })
        await tarefaRenderizacao.promise
        if (cancelado) {
          return
        }

        const conteudo = await pagina.getTextContent()
        const encontrados = agruparItensEmTrechos(conteudo.items, viewportCss)
        setTrechos(encontrados)
        aoCarregar(numero, encontrados)
      } catch (erro) {
        if (cancelado) {
          return
        }
        console.error('Erro ao renderizar a página do PDF:', erro)
        aoFalhar('Não foi possível renderizar esta página do PDF.')
      } finally {
        if (!cancelado) {
          setCarregando(false)
        }
      }
    }

    void renderizarPagina()

    return () => {
      cancelado = true
      tarefaRenderizacao?.cancel()
    }
  }, [aoCarregar, aoFalhar, documento, larguraDisponivel, numero])

  const estiloPagina: CSSProperties = {
    width: dimensoes.largura > 0 ? `${dimensoes.largura}px` : '100%',
    height: dimensoes.altura > 0 ? `${dimensoes.altura}px` : undefined,
  }

  return (
    <div className="pdf-page-host" ref={contenedorRef}>
      {carregando && <p className="page-status">Renderizando página {numero}…</p>}
      <div className="pdf-page" style={estiloPagina}>
        <canvas
          ref={canvasRef}
          className="pdf-canvas"
          aria-label={`Página ${numero} do documento`}
        />
        <div className="highlight-layer" aria-label="Trechos do documento">
          {trechos.map((trecho, indice) =>
            trecho.rects.map((rect, rectIndice) => (
              <button
                key={`${indice}-${rectIndice}`}
                ref={
                  indice === indiceAtivo && rectIndice === 0
                    ? destaqueRef
                    : null
                }
                type="button"
                className={`phrase-highlight${indice === indiceAtivo ? ' is-active' : ''}`}
                style={{
                  left: `${rect.x}%`,
                  top: `${rect.y}%`,
                  width: `${rect.w}%`,
                  height: `${rect.h}%`,
                }}
                aria-label={`Ler trecho ${indice + 1}: ${trecho.textoLimpo}`}
                title={trecho.textoLimpo}
                onClick={() => aoSelecionar(indice)}
              />
            )),
          )}
        </div>
      </div>
    </div>
  )
}

export default PdfPage
