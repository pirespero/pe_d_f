# Lector

Leitura em voz alta, com personalidade. Lector é um leitor de PDF para estudos, desenvolvido com React 19, TypeScript e Vite 8. O PDF é aberto, renderizado e processado localmente no navegador, com marca-texto sincronizado à leitura e uma persona definida em [`src/services/falas.ts`](src/services/falas.ts).

O documento não é enviado ao servidor. Quando o TTS online está configurado, os trechos solicitados são enviados ao Worker para gerar áudio e comentários. O cadastro guarda dados básicos da conta e o progresso da leitura; a chave Gemini opcional fica apenas no localStorage do navegador.

## Voz e arquitetura TTS

- O front-end agrupa frases consecutivas da mesma página em blocos de aproximadamente 1.100 caracteres, reduzindo chamadas ao serviço. O marca-texto acompanha o progresso dentro do bloco.
- [`src/services/tts.ts`](src/services/tts.ts) solicita e reproduz áudio, mantém cache persistente em IndexedDB, converte PCM/L16 para WAV, pré-carrega o próximo bloco e permite controlar a velocidade.
- A leitura do livro usa a velocidade selecionada; falas da persona são sempre reproduzidas em 1x.
- Se a cota gratuita for excedida (HTTP 429), houver falha de rede ou o dispositivo estiver offline, o trecho atual continua com a Web Speech API e o Worker volta a ser tentado no próximo bloco.
- O Worker fino em [`worker/index.ts`](worker/index.ts), configurado como `pe-d-f-tts`, encaminha o texto ao modelo `gemini-3.8-flash-lite-tts` (Free Tier). A voz masculina de assinatura é `Puck`; é possível enviar uma voz alternativa.
- O Worker configurado em `VITE_TTS_WORKER_URL` também atende autenticação, preferências e estante D1. A chave BYOK é enviada apenas no cabeçalho `X-Gemini-Key`.

## Configuração local

Crie `.env.local` na raiz — esse arquivo é ignorado pelo Git e nunca deve ser commitado:

```dotenv
VITE_TTS_WORKER_URL=https://pe-d-f-tts.rodolfoapires1.workers.dev
```

Configure os secrets do Worker sem incluí-los no repositório:

```bash
cd worker
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GEMINI_VOICE_NAME
```

Use `Puck` como valor para `GEMINI_VOICE_NAME` para manter a voz de assinatura. Os comandos solicitam os valores de forma interativa; não os coloque neste README ou em arquivos versionados.

Instale as dependências e inicie o leitor:

```bash
npm install
npm run dev
```

Para gerar o build de produção:

```bash
npm run build
```

## Próximos passos

- A integração de `tts.ts` com `App.tsx` e `persona.ts` já está implementada.
- Aplicar fade-out de 20 ms ao PCM/WAV para eliminar o chiado no final do áudio.
- Publicar o front-end no Cloudflare Pages.
