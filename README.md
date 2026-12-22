# pe_d_f 📄🔊

Leitor de PDF focado em **acessibilidade** e **privacidade**: o arquivo é processado localmente no navegador, sem envio para servidores externos.

> ⚠️ Projeto em desenvolvimento. Atualmente extrai o texto da primeira página do PDF e segmenta o conteúdo em frases; a leitura em voz (Text-to-Speech) e o suporte a múltiplas páginas estão no roadmap.

## Sobre o projeto

O objetivo do **pe_d_f** é tornar a leitura de arquivos PDF mais simples e acessível — especialmente para quem usa leitores de tela, precisa de navegação por frases ou prefere ouvir o conteúdo.

## Funcionalidades

- [x] Carregamento e processamento de PDF localmente no navegador (`pdf.js`)
- [x] Extração de texto da primeira página
- [x] Divisão do texto em frases para facilitar a leitura
- [ ] Leitura em voz alta (Text-to-Speech / Web Speech API)
- [ ] Suporte a múltiplas páginas e navegação entre elas
- [ ] Controles acessíveis por teclado e leitor de tela (`aria-label`, foco visível)

## Stack técnica

| Camada | Tecnologia |
|---|---|
| Front-end | React + TypeScript |
| Bundler / Dev | Vite |
| Linter | Oxlint |
| Processamento de PDF | `pdf.js` |

## Como rodar localmente

```bash
# clonar o repositório
git clone [https://github.com/pirespero/pe_d_f.git](https://github.com/pirespero/pe_d_f.git)
cd pe_d_f

# instalar dependências
npm install

# iniciar em modo de desenvolvimento
npm run dev