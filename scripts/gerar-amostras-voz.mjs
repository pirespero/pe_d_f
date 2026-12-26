import { spawn } from 'node:child_process'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const endpoint = 'https://pe-d-f-tts.rodolfoapires1.workers.dev/'
const voices = ['Puck', 'Kore', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr']
const outputDirectory = fileURLToPath(new URL('../public/vozes/', import.meta.url))

async function convertToMp3(input, mimeType, outputPath) {
  const normalizedMimeType = mimeType.toLowerCase()
  let inputArguments
  if (normalizedMimeType.startsWith('audio/wav') || normalizedMimeType.startsWith('audio/x-wav')) {
    inputArguments = ['-i', 'pipe:0']
  } else if (normalizedMimeType.startsWith('audio/l16')) {
    const rate = Number(normalizedMimeType.match(/rate=(\d+)/)?.[1] ?? 24000)
    const channels = Number(normalizedMimeType.match(/channels=(\d+)/)?.[1] ?? 1)
    inputArguments = ['-f', 's16be', '-ar', String(rate), '-ac', String(channels), '-i', 'pipe:0']
  } else {
    throw new Error(`Formato retornado não reconhecido: ${mimeType}`)
  }

  await new Promise((resolve, reject) => {
    const process = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        ...inputArguments,
        '-vn',
        '-codec:a',
        'libmp3lame',
        '-b:a',
        '128k',
        '-f',
        'mp3',
        outputPath,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    )
    let errorOutput = ''
    process.stderr.setEncoding('utf8')
    process.stderr.on('data', (chunk) => {
      errorOutput += chunk
    })
    process.on('error', reject)
    process.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(errorOutput || `ffmpeg terminou com código ${code}`))
    })
    process.stdin.end(input)
  })
}

await mkdir(outputDirectory, { recursive: true })

for (const voice of voices) {
  const outputPath = path.join(outputDirectory, `${voice.toLowerCase()}.mp3`)
  try {
    await access(outputPath)
    console.log(`${voice}: arquivo já gerado; mantendo`)
    continue
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      texto: `Olá, esta é a voz ${voice} do Lector.`,
      tipo: 'leitura',
      voz: voice,
    }),
  })
  const result = await response.json()
  if (!response.ok || typeof result.data !== 'string') {
    throw new Error(`Falha na voz ${voice}: HTTP ${response.status} (${result.erro ?? 'resposta inválida'})`)
  }

  const audioData = Buffer.from(result.data, 'base64')
  const temporaryPath = `${outputPath}.tmp`
  try {
    if (result.mimeType?.toLowerCase().startsWith('audio/mpeg')) {
      await writeFile(temporaryPath, audioData)
    } else {
      await convertToMp3(audioData, result.mimeType ?? '', temporaryPath)
    }

    const mp3 = await readFile(temporaryPath)
    if (mp3.length < 4 || mp3.toString('ascii', 0, 3) !== 'ID3') {
      throw new Error(`A saída de ${voice} não parece ser um arquivo MP3 válido.`)
    }
    await rename(temporaryPath, outputPath)
    console.log(`${voice}: ${result.mimeType} -> ${path.basename(outputPath)} (${mp3.length} bytes)`)
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }
}
