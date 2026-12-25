CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  aceite_termos_em TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS preferencias (
  usuario_id TEXT PRIMARY KEY,
  tema TEXT NOT NULL DEFAULT 'papel',
  voz TEXT NOT NULL DEFAULT 'Puck',
  velocidade REAL NOT NULL DEFAULT 1.0,
  humor_persona TEXT NOT NULL DEFAULT 'acida',
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS progresso_leitura (
  id TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  titulo_pdf TEXT NOT NULL,
  pagina_atual INTEGER NOT NULL DEFAULT 1,
  total_paginas INTEGER NOT NULL DEFAULT 1,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(usuario_id, titulo_pdf),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);
