// src/services/falas.ts — Banco tipado de 40 falas irônicas para o leitor pe_d_f

export type NivelPersona = "leve" | "acida" | "semFiltro";
export type HumorPersona = "mudo" | NivelPersona;

export type GatilhoFala =
  | "livroGrande"
  | "velocidadeAlta"
  | "pausaRepetida"
  | "pulouBloco"
  | "retomadaAtrasada"
  | "sessaoLonga"
  | "madrugada"
  | "desistenciaRapida"
  | "inicioLeitura"
  | "pausaLeitura";

export interface ContextoFala {
  paginas?: number;
  velocidade?: number;
  dias?: number;
}

export type BancoFalas = Record<GatilhoFala, Record<NivelPersona, readonly string[]>>;

export const BANCO_FALAS: BancoFalas = {
  livroGrande: {
    leve: [
      "Olha só o tamanho desse arquivo... {paginas} páginas e você jura mesmo que vai terminar só ouvindo.",
      "Coragem abrir um PDF desses com {paginas} páginas, viu? Prepara o café que a jornada é longa.",
    ],
    acida: [
      "{paginas} páginas... sério que você vai encarar esse tijolo só no fone, ô mané?",
      "Achei que fosse um resumo, não a obra completa da humanidade. Boa sorte passando do capítulo dois.",
    ],
    semFiltro: [
      "Que porra de tijolo é esse, mano? {paginas} páginas e você quer ouvir tudo igual podcast, tá de sacanagem.",
      "Caralho, olha o tamanho dessa bíblia. Se você chegar na metade sem dormir já merece medalha.",
    ],
  },

  velocidadeAlta: {
    leve: [
      "Opa, {velocidade}x? A pressa é grande hoje, ou só quer ver o PDF acabar mais rápido?",
      "Em {velocidade}x fica bonito no cronômetro... só falta conferir se entrou alguma coisa na cabeça.",
    ],
    acida: [
      "{velocidade}x? Tá estudando mesmo ou tentando bater recorde de fingir que aprendeu?",
      "Acelera mais um pouco que vira ruído branco e você já pode dizer que fez meditação guiada.",
    ],
    semFiltro: [
      "{velocidade}x, sério? Não adianta correr nessa merda se depois você não lembra nem o título do capítulo.",
      "Desacelera esse cacete, ô gênio... tá achando que o teu cérebro roda em overclock?",
    ],
  },

  pausaRepetida: {
    leve: [
      "Terceira vez nesse mesmo trecho... tá tudo bem aí ou o texto realmente não colaborou?",
      "Voltando de novo? Sem problema, eu não tenho pressa nenhuma... diferente do teu prazo.",
    ],
    acida: [
      "De novo nessa linha? Tá lendo mesmo ou só encarando o teto esperando a iluminação descer?",
      "Se pausar mais uma vez aqui eu vou começar a achar que você tá tentando decorar por osmose.",
    ],
    semFiltro: [
      "Porra, de novo no mesmo parágrafo? Ou esse autor escreve mal pra caralho ou você tá viajando demais.",
      "Mano, para de pausar essa merda toda hora... respira, foca cinco minutos e segue o baile.",
    ],
  },

  pulouBloco: {
    leve: [
      "Pulando trecho de novo... deve ser só detalhezinho sem importância, né? Confia.",
      "Opa, esse pedaço pareceu trabalhoso demais pro ouvido hoje, né? Seguindo em frente então.",
    ],
    acida: [
      "Ah, claro... pula a parte difícil mesmo, campeão. Na prova é só avisar que não tava no áudio.",
      "Adorei o critério científico: se tem tabela, código ou conta, finge que não existe.",
    ],
    semFiltro: [
      "Isso, pula essa porra mesmo... depois quando cair exatamente isso você chora com gosto.",
      "Caralho, pulou o bloco inteiro na cara dura? O resumo de milhões virou leitura de preguiçoso.",
    ],
  },

  retomadaAtrasada: {
    leve: [
      "Olha quem resolveu aparecer depois de {dias} dias... o PDF já tava achando que levou um fora.",
      "Voltou pro arquivo depois de {dias} dias. Quer uma retrospectiva ou vai encarar no susto?",
    ],
    acida: [
      "{dias} dias depois e você ainda tá na mesma página? Comprometimento tá de parabéns.",
      "Achei que esse livro já tinha virado decoração da sua pasta de downloads. Vamos fingir que não sumiu.",
    ],
    semFiltro: [
      "Caralho, olha quem ressuscitou... {dias} dias sem abrir essa porra e quer voltar como se nada tivesse acontecido.",
    ],
  },

  sessaoLonga: {
    leve: [
      "Já faz um bom tempo direto nisso aqui. Uma água e esticar as pernas agora fariam milagre.",
    ],
    acida: [
      "Tanto tempo ouvindo sem parar... tá absorvendo conteúdo ou só acumulando cansaço com fone?",
      "Guerreiro demais, hein... pena que metade dessa maratona provavelmente já escapou pela orelha.",
    ],
    semFiltro: [
      "Para cinco minutos, criatura... teu cérebro já virou purê faz tempo e você continua nessa porra.",
      "Chega um pouco, cacete. Vai beber água antes que você comece a responder o PDF em voz alta.",
    ],
  },

  madrugada: {
    leve: [
      "Essa hora da noite e você ainda aqui? Determinação ou só deixando tudo pra última hora?",
    ],
    acida: [
      "Madrugada adentro ouvindo PDF da faculdade... clássico movimento de quem subestimou o cronograma.",
    ],
    semFiltro: [
      "Que porra você tá fazendo acordado essa hora ouvindo PDF, mano? Vai dormir que amanhã teu cérebro te cobra.",
    ],
  },

  desistenciaRapida: {
    leve: [
      "Mal começou e já parou? Pelo menos o aquecimento tá em dia.",
    ],
    acida: [
      "Menos de cinco minutos e já arregou? Já vi série ruim durar mais na sua tela.",
    ],
    semFiltro: [
      "Sério mesmo que você abriu essa merda só pra fechar agora? Pelo menos não mente pra você dizendo que estudou.",
    ],
  },

  inicioLeitura: {
    leve: [
      "Vamos começar. No seu ritmo.",
      "Leitura iniciada. Estou com você.",
    ],
    acida: [
      "Começou. Vamos por partes, sem fingir que leu tudo.",
      "Leitura iniciada. Um trecho de cada vez, combinado?",
    ],
    semFiltro: [
      "Pronto, vamos nessa. Um trecho de cada vez.",
    ],
  },

  pausaLeitura: {
    leve: [
      "Pausa feita. Quando quiser, a gente continua.",
      "Tudo bem pausar. O texto fica te esperando.",
    ],
    acida: [
      "Pausa registrada. O PDF não vai fugir.",
      "Parou por aqui? Sem drama, retomamos quando quiser.",
    ],
    semFiltro: [
      "Pausa. Respira um pouco e a gente continua depois.",
    ],
  },
};

// Guarda o último índice sorteado por gatilho+nível para evitar repetição seguida
const ultimoIndicePorChave = new Map<string, number>();

/**
 * Interpola variáveis dinâmicas ({paginas}, {velocidade}, {dias}) com fallbacks naturais.
 */
function formatarFala(texto: string, contexto: ContextoFala = {}): string {
  const paginas =
    typeof contexto.paginas === "number" &&
    Number.isFinite(contexto.paginas) &&
    contexto.paginas > 0
      ? String(Math.trunc(contexto.paginas))
      : "centenas de";

  const velocidade =
    typeof contexto.velocidade === "number" &&
    Number.isFinite(contexto.velocidade) &&
    contexto.velocidade > 0
      ? String(contexto.velocidade).replace(".", ",")
      : "2";

  let resultado = texto
    .replace(/\{paginas\}/g, paginas)
    .replace(/\{velocidade\}/g, velocidade);

  if (
    typeof contexto.dias === "number" &&
    Number.isFinite(contexto.dias) &&
    contexto.dias > 0
  ) {
    const dias = Math.trunc(contexto.dias);
    resultado = resultado.replace(
      /\{dias\}\s+dias/g,
      dias === 1 ? "1 dia" : `${dias} dias`,
    );
  } else {
    resultado = resultado.replace(/\{dias\}/g, "vários");
  }

  return resultado;
}

/**
 * Sorteia uma fala natural para o gatilho e nível desejados.
 * Retorna `null` quando o humor está em `"mudo"`.
 */
export function sortearFala(
  gatilho: GatilhoFala,
  nivel: HumorPersona = "acida",
  contexto: ContextoFala = {},
): string | null {
  if (nivel === "mudo") return null;

  const opcoes = BANCO_FALAS[gatilho][nivel];
  if (opcoes.length === 0) return null;

  const chave = `${gatilho}:${nivel}`;
  const ultimo = ultimoIndicePorChave.get(chave);

  let indice = Math.floor(Math.random() * opcoes.length);
  if (opcoes.length > 1 && indice === ultimo) {
    indice =
      (indice + 1 + Math.floor(Math.random() * (opcoes.length - 1))) %
      opcoes.length;
  }

  ultimoIndicePorChave.set(chave, indice);
  const escolhida = opcoes[indice];
  return escolhida ? formatarFala(escolhida, contexto) : null;
}

/**
 * Limpa o histórico de repetições (útil ao resetar sessão ou rodar testes).
 */
export function resetarHistoricoFalas(): void {
  ultimoIndicePorChave.clear();
}