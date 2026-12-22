import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

export async function arquivoTemCabecalhoPdf(arquivo: File): Promise<boolean> {
  const inicio = await arquivo.slice(0, 1024).text()
  return inicio.includes('%PDF-')
}

export async function criarTarefaPdf(
  arquivo: File,
): Promise<PDFDocumentLoadingTask> {
  const dados = new Uint8Array(await arquivo.arrayBuffer())
  return getDocument({ data: dados })
}
