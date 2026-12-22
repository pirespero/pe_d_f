# AGENTS.md — pe_d_f

Guia de contexto e regras para assistentes de IA e contribuidores.

## Visão geral
Leitor de PDF focado em acessibilidade e privacidade.
- **Status atual:** extrai o texto da primeira página do PDF e divide o conteúdo em frases.
- **Próximo objetivo:** implementar leitura em voz (Text-to-Speech / Web Speech API) e suporte a múltiplas páginas.

## Stack técnica
- **Front-end:** React, TypeScript, Vite
- **Linter:** Oxlint
- **Processamento de PDF:** `pdf.js`

## Regras obrigatórias
1. **Acessibilidade (requisito principal):**
   - Todo controle interativo (abrir arquivo, avançar frase, play/pause) deve ter rótulos claros para leitor de tela (`aria-label`, HTML semântico e navegação por teclado).
   - Mantenha contraste adequado e foco visível nos elementos interativos.
2. **Privacidade e segurança:**
   - O processamento do PDF deve acontecer **100% localmente no navegador** (client-side via `pdf.js`), sem enviar arquivos do usuário para servidores externos.
   - Nunca adicione chaves, tokens ou dados sensíveis ao repositório.
3. **Código e escopo:**
   - Mantenha TypeScript tipado (evite `any`).
   - Alterações pequenas e focadas no que foi pedido — não refatore arquivos sem necessidade.
   - Antes de sugerir commits, explique o que mudou e como testar localmente (`npm run dev`).