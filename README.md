# Lector

Lector é um leitor de PDF com narração por voz, projetado com foco em acessibilidade e privacidade. O app processa os documentos localmente no navegador e pode ser instalado como PWA.

**Produção:** [https://pe-d-f.pages.dev](https://pe-d-f.pages.dev)

## Arquitetura

- **Frontend:** React, Vite e TypeScript, publicado no Cloudflare Pages no projeto `pe-d-f`.
- **Backend:** Cloudflare Worker em [`pe-d-f-tts.rodolfoapires1.workers.dev`](https://pe-d-f-tts.rodolfoapires1.workers.dev), responsável pelas rotas de conta, preferências, progresso e serviços de voz.
- **Banco:** Cloudflare D1, banco `lector-db`, vinculado ao Worker.
- **PDFs:** abertos e processados localmente; o arquivo não é enviado ao Worker.

## Vozes

As cinco vozes disponíveis são **Puck**, **Kore**, **Fenrir**, **Leda** e **Orus**. Suas amostras são arquivos MP3 estáticos em `public/vozes/`, servidos pelo próprio site via HTTP. Ouvir essas amostras não faz chamadas à API nem gera custo de API.

## Funcionalidades e acessibilidade

- Leitura de PDFs com controles de reprodução, navegação e velocidade.
- Cadastro e login com validação de senha entre 8 e 256 caracteres e botão acessível para mostrar ou ocultar a senha.
- O link “Esqueci minha senha” informa, com aviso acessível, que a recuperação automática por e-mail ainda não está disponível.
- Estante e progresso de leitura sincronizados com a conta.
- PWA instalável: manifest, ícones de 192×192, 512×512 e maskable, service worker e botão “Instalar app” no dashboard. O service worker mantém em cache apenas recursos do app e não intercepta as rotas `/api/`, `/auth/` ou os arquivos `/vozes/`.
- Interface com semântica HTML, rótulos para leitores de tela, avisos anunciados e navegação por teclado.
- Termos de Uso e Política de Privacidade apresentados no fluxo de cadastro.

## Rodar localmente

Requer Node.js e npm. Instale as dependências e inicie o frontend:

```bash
npm ci
npm run dev
```

Para conectar o frontend ao Worker, crie `.env.local` na raiz (não versione esse arquivo):

```dotenv
VITE_TTS_WORKER_URL=https://pe-d-f-tts.rodolfoapires1.workers.dev
```

## Validar

Execute na raiz do repositório:

```bash
npm run build
cd worker && npx tsc --noEmit
cd ..
npm run lint
npm test
```

## Deploy

Autentique o Wrangler com `npx wrangler login`. Para publicar o frontend no Cloudflare Pages:

```bash
npm run build
npx wrangler pages deploy dist --project-name pe-d-f
```

Configure no projeto Pages a variável `VITE_TTS_WORKER_URL` com a URL do Worker. Para publicar o Worker:

```bash
cd worker
npx wrangler deploy
```

Configure os secrets necessários no Worker sem adicioná-los ao repositório:

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GEMINI_VOICE_NAME
```
