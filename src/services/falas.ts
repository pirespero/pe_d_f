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
  | "pausaLeitura"
  | "humorMudou"
  | "ultimaPagina";

export interface ContextoFala {
  paginas?: number;
  velocidade?: number;
  dias?: number;
  humor?: NivelPersona;
}

export type BancoFalas = Record<GatilhoFala, Record<NivelPersona, readonly string[]>>;

export const BANCO_FALAS: BancoFalas = {
  livroGrande: {
    leve: [
      "Olha só o tamanho desse arquivo... {paginas} páginas e você jura mesmo que vai terminar só ouvindo.",
      "Coragem abrir um PDF desses com {paginas} páginas, viu? Prepara o café que a jornada é longa.",
      "{paginas} páginas pela frente. Vamos dividir esse desafio em trechos menores.",
    ],
    acida: [
      "{paginas} páginas... sério que você vai encarar esse tijolo só no fone, ô mané?",
      "Achei que fosse um resumo, não a obra completa da humanidade. Boa sorte passando do capítulo dois.",
      "Esse PDF tem {paginas} páginas. Pelo menos agora você não pode dizer que não sabia.",
    ],
    semFiltro: [
      "Que porra de tijolo é esse, mano? {paginas} páginas e você quer ouvir tudo igual podcast, tá de sacanagem.",
      "Caralho, olha o tamanho dessa bíblia. Se você chegar na metade sem dormir já merece medalha.",
      "{paginas} páginas nessa bagaça. Vai por partes que ninguém aqui é máquina.",
    ],
  },

  velocidadeAlta: {
    leve: [
      "Opa, {velocidade}x? A pressa é grande hoje, ou só quer ver o PDF acabar mais rápido?",
      "Em {velocidade}x fica bonito no cronômetro... só falta conferir se entrou alguma coisa na cabeça.",
      "Leitura em {velocidade}x. Se ficar rápido demais, é só ajustar de novo.",
    ],
    acida: [
      "{velocidade}x? Tá estudando mesmo ou tentando bater recorde de fingir que aprendeu?",
      "Acelera mais um pouco que vira ruído branco e você já pode dizer que fez meditação guiada.",
      "Em {velocidade}x, hein? Depois não reclama se o capítulo passar voando.",
    ],
    semFiltro: [
      "{velocidade}x, sério? Não adianta correr nessa merda se depois você não lembra nem o título do capítulo.",
      "Desacelera esse cacete, ô gênio... tá achando que o teu cérebro roda em overclock?",
      "{velocidade}x nessa porra? Se não der pra acompanhar, baixa essa velocidade.",
    ],
  },

  pausaRepetida: {
    leve: [
      "Terceira vez nesse mesmo trecho... tá tudo bem aí ou o texto realmente não colaborou?",
      "Voltando de novo? Sem problema, eu não tenho pressa nenhuma... diferente do teu prazo.",
      "Esse trecho merece uma segunda chance. Vamos tentar mais uma vez.",
    ],
    acida: [
      "De novo nessa linha? Tá lendo mesmo ou só encarando o teto esperando a iluminação descer?",
      "Se pausar mais uma vez aqui eu vou começar a achar que você tá tentando decorar por osmose.",
      "Voltou nesse pedaço outra vez. Talvez agora o texto resolva fazer sentido.",
    ],
    semFiltro: [
      "Porra, de novo no mesmo parágrafo? Ou esse autor escreve mal pra caralho ou você tá viajando demais.",
      "Mano, para de pausar essa merda toda hora... respira, foca cinco minutos e segue o baile.",
      "Mais uma volta nesse trecho. Foca nessa bagaça e vamos seguir em frente.",
    ],
  },

  pulouBloco: {
    leve: [
      "Pulando trecho de novo... deve ser só detalhezinho sem importância, né? Confia.",
      "Opa, esse pedaço pareceu trabalhoso demais pro ouvido hoje, né? Seguindo em frente então.",
      "Trecho pulado. Se precisar, dá para voltar nele a qualquer momento.",
    ],
    acida: [
      "Ah, claro... pula a parte difícil mesmo, campeão. Na prova é só avisar que não tava no áudio.",
      "Adorei o critério científico: se tem tabela, código ou conta, finge que não existe.",
      "Foi direto para o próximo trecho. Espero que esse detalhe não caia na prova.",
    ],
    semFiltro: [
      "Isso, pula essa porra mesmo... depois quando cair exatamente isso você chora com gosto.",
      "Caralho, pulou o bloco inteiro na cara dura? O resumo de milhões virou leitura de preguiçoso.",
      "Pulou essa parte toda? Depois não vem culpar o PDF se faltou contexto.",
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
      "Sumiu por {dias} dias e voltou direto pra essa página? Coragem ou memória de peixe, escolhe aí.",
      "Essa pausa de {dias} dias foi planejamento ou você só esqueceu completamente desse PDF?",
    ],
  },

  sessaoLonga: {
    leve: [
      "Já faz um bom tempo direto nisso aqui. Uma água e esticar as pernas agora fariam milagre.",
      "Você já está há um tempão por aqui. Que tal respirar um pouco antes do próximo trecho?",
      "Maratona em andamento. Uma pausa curta também faz parte de uma boa leitura.",
    ],
    acida: [
      "Tanto tempo ouvindo sem parar... tá absorvendo conteúdo ou só acumulando cansaço com fone?",
      "Guerreiro demais, hein... pena que metade dessa maratona provavelmente já escapou pela orelha.",
      "Já faz um bom tempo. Seu foco ainda está no texto ou entrou no modo papel de parede?",
    ],
    semFiltro: [
      "Para cinco minutos, criatura... teu cérebro já virou purê faz tempo e você continua nessa porra.",
      "Chega um pouco, cacete. Vai beber água antes que você comece a responder o PDF em voz alta.",
      "Já deu de moer a cabeça por agora. Levanta, bebe água e depois volta pra essa bagaça.",
    ],
  },

  madrugada: {
    leve: [
      "Essa hora da noite e você ainda aqui? Determinação ou só deixando tudo pra última hora?",
      "A noite já está avançada. Espero que essa leitura esteja valendo o sono que você está trocando.",
      "Ainda estudando a essa hora? Vai com calma e não esquece de descansar.",
    ],
    acida: [
      "Madrugada adentro ouvindo PDF da faculdade... clássico movimento de quem subestimou o cronograma.",
      "Virou a noite com o PDF? O calendário provavelmente avisou, mas você preferiu ignorar.",
      "Estudo na madrugada: a velha estratégia de negociar com o próprio sono.",
    ],
    semFiltro: [
      "Que porra você tá fazendo acordado essa hora ouvindo PDF, mano? Vai dormir que amanhã teu cérebro te cobra.",
      "Madrugada e ainda nesse PDF? Vai dormir antes que amanhã você não lembre nem do próprio nome.",
      "Essa hora não é milagre acadêmico, é falta de sono. Fecha essa porra e descansa.",
    ],
  },

  desistenciaRapida: {
    leve: [
      "Mal começou e já parou? Pelo menos o aquecimento tá em dia.",
      "Pausa rápida. Foi só um teste de áudio ou o texto já pediu arrego?",
      "Começou e parou num piscar de olhos. Tudo bem, o próximo trecho continua aqui.",
    ],
    acida: [
      "Menos de cinco minutos e já arregou? Já vi série ruim durar mais na sua tela.",
      "Essa foi uma sessão-relâmpago. O PDF mal teve tempo de se apresentar.",
      "Pausa antes de engrenar? Pelo menos você foi consistente com a falta de compromisso.",
    ],
    semFiltro: [
      "Sério mesmo que você abriu essa merda só pra fechar agora? Pelo menos não mente pra você dizendo que estudou.",
      "Nem deu tempo de começar e já pausou essa porcaria? Tenta mais uma vez, vai.",
      "Essa pausa veio mais rápido que a leitura. Respira e decide se vai encarar o PDF.",
    ],
  },

  inicioLeitura: {
    leve: [
      "Vamos começar. No seu ritmo.",
      "Leitura iniciada. Estou com você.",
      "Pronto para mais um trecho? Vamos com calma, uma página por vez.",
      "Começando a leitura. Você acompanha no seu ritmo.",
    ],
    acida: [
      "Começou. Vamos por partes, sem fingir que leu tudo.",
      "Leitura iniciada. Um trecho de cada vez, combinado?",
      "Vamos lá. Dessa vez, tenta prestar atenção no que o PDF está dizendo.",
      "Leitura no ar. Um trecho por vez, sem pular direto para a conclusão.",
    ],
    semFiltro: [
      "Pronto, vamos nessa. Um trecho de cada vez.",
      "Bora encarar esse PDF. Sem pressa e sem fingir que entendeu.",
      "Começou. Foco nesse trecho e depois a gente vê o próximo.",
    ],
  },

  pausaLeitura: {
    leve: [
      "Pausa feita. Quando quiser, a gente continua.",
      "Tudo bem pausar. O texto fica te esperando.",
      "Leitura em pausa. Aproveita o intervalo e volta quando estiver pronto.",
    ],
    acida: [
      "Pausa registrada. O PDF não vai fugir.",
      "Parou por aqui? Sem drama, retomamos quando quiser.",
      "Pausa feita. O livro continua exatamente onde você deixou.",
    ],
    semFiltro: [
      "Pausa. Respira um pouco e a gente continua depois.",
      "Parou? Beleza. Essa leitura fica aqui esperando você voltar.",
      "Pausa feita. Descansa a cabeça e depois encara o próximo trecho.",
    ],
  },

  humorMudou: {
    leve: [
      "Tom ajustado para {humor}. Vamos manter a leitura confortável.",
      "Mudei o jeito de comentar para {humor}. Você continua no comando.",
      "Novo tom: {humor}. Espero que combine melhor com a leitura.",
    ],
    acida: [
      "Agora o humor é {humor}. Pelo menos uma coisa nessa sessão foi ajustada.",
      "Tom atualizado para {humor}. Uma decisão sensata, finalmente.",
      "Mudou para {humor}. Vamos ver se esse estilo combina com o seu foco.",
    ],
    semFiltro: [
      "Pronto, agora é {humor}. Se não gostar, a culpa da escolha é sua.",
      "Humor trocado para {humor}. Pelo menos isso você conseguiu decidir rápido.",
      "Agora vai no modo {humor}. Não diz que eu não avisei.",
    ],
  },

  ultimaPagina: {
    leve: [
      "Chegamos à última página. Você está quase no fim!",
      "Última página à vista. Um último esforço e pronto.",
      "Olha só, a última página. Você conseguiu chegar até aqui.",
    ],
    acida: [
      "Última página. Impressionante, o PDF não conseguiu te vencer.",
      "Chegamos ao fim. Agora só falta descobrir o que você lembra.",
      "A última página! Viu só? Não era só abrir o arquivo e abandonar.",
    ],
    semFiltro: [
      "Última página, caramba. Agora termina essa porra com estilo.",
      "Chegou no fim desse PDF. Pode comemorar, você sobreviveu ao tijolo.",
      "Última página. Fecha essa bagaça e vai descansar, você merece.",
    ],
  },
};

const ultimaFalaPorNivel = new Map<NivelPersona, string>();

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

  const nomesHumor: Record<NivelPersona, string> = {
    leve: "leve",
    acida: "ácido",
    semFiltro: "sem filtro",
  };
  resultado = resultado.replace(
    /\{humor\}/g,
    contexto.humor ? nomesHumor[contexto.humor] : "diferente",
  );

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

  const falas = opcoes.map((opcao) => formatarFala(opcao, contexto));
  const ultimaFala = ultimaFalaPorNivel.get(nivel);
  const semRepeticao =
    falas.length > 1
      ? falas.filter((fala) => fala !== ultimaFala)
      : falas;
  const alternativas = semRepeticao.length > 0 ? semRepeticao : falas;
  const indice = Math.floor(Math.random() * alternativas.length);
  const escolhida = alternativas[indice];
  if (escolhida !== undefined) {
    ultimaFalaPorNivel.set(nivel, escolhida);
  }
  return escolhida ?? null;
}

/**
 * Limpa o histórico de repetições (útil ao resetar sessão ou rodar testes).
 */
export function resetarHistoricoFalas(): void {
  ultimaFalaPorNivel.clear();
}