// Contrato entre navegador e Worker. Fonte única: o Worker valida com estes schemas
// e o mesmo schema de resposta é enviado à OpenAI como JSON Schema estrito.
import { z } from "zod";

export const LIMITES = {
  bytesPorArquivo: 20 * 1024 * 1024,
  // Lote do financeiro junta ~350–400 extratos (1 página cada) num PDF só.
  paginasPorDocumento: 1000,
  // Teto provisório; recalibrar após escolher o modelo e medir documentos reais.
  caracteresTotais: 400_000,
  // Abaixo disso, por página em média, o PDF provavelmente é digitalizado.
  caracteresMinimosPorPagina: 20,
} as const;

const IdDocumento = z.enum(["A", "B"]);

const Pagina = z.strictObject({
  numero: z.int().min(1).max(LIMITES.paginasPorDocumento),
  texto: z.string(),
});

const Documento = z.strictObject({
  id: IdDocumento,
  paginas: z.array(Pagina).min(1).max(LIMITES.paginasPorDocumento),
});

export const PedidoAnalise = z
  .strictObject({ documentos: z.tuple([Documento, Documento]) })
  .refine((p) => p.documentos[0].id === "A" && p.documentos[1].id === "B", "ordem dos documentos")
  .refine(
    (p) => p.documentos.flatMap((d) => d.paginas).reduce((n, pg) => n + pg.texto.length, 0) <= LIMITES.caracteresTotais,
    "texto muito extenso",
  );
export type PedidoAnalise = z.infer<typeof PedidoAnalise>;

// PROVISÓRIO: estrutura genérica até definirmos os tipos de documento e as regras de conferência.
const Referencia = z.strictObject({
  documento: IdDocumento,
  pagina: z.int(),
  trecho_literal: z.string(),
});

export const ResultadoAnalise = z.strictObject({
  resumo: z.string(),
  documentos: z.array(
    z.strictObject({ id: IdDocumento, tipo: z.string(), periodo: z.string().nullable() }),
  ),
  itens: z.array(
    z.strictObject({
      descricao: z.string(),
      valor_texto: z.string().nullable(),
      data_texto: z.string().nullable(),
      origem: z.enum(["literal", "interpretado"]),
      referencia: Referencia,
    }),
  ),
  divergencias: z.array(
    z.strictObject({
      descricao: z.string(),
      precisa_confirmacao: z.boolean(),
      referencias: z.array(Referencia),
    }),
  ),
  nao_identificado: z.array(z.string()),
  observacoes: z.array(z.string()),
});
export type ResultadoAnalise = z.infer<typeof ResultadoAnalise>;
export type Referencia = z.infer<typeof Referencia>;

// Repasses represados (guardados no Supabase até a conferência ser concluída). Espelha Recibo/Repasse de src/nido/ler.ts.
const Txt = z.string().max(2000);
const Centavos = z.int();
const Recibo = z.strictObject({
  arquivo: Txt,
  pagina: z.int(),
  origem: Txt.optional(),
  contrato: Txt,
  locatario: Txt,
  locador: Txt,
  endereco: Txt,
  vencimento: Txt,
  linhas: z.array(z.strictObject({ vencimento: Txt, historico: Txt, debito: Centavos, credito: Centavos })).max(500),
  pago: Centavos,
});
const Repasse = z.strictObject({
  arquivo: Txt,
  pagina: z.int(),
  origem: Txt.optional(),
  proprietario: Txt,
  banco: Txt,
  pagamento: z.strictObject({ documento: Txt, forma: Txt, agencia: Txt, conta: Txt, tipoConta: Txt, descricao: Txt }),
  contrato: Txt,
  endereco: Txt,
  situacao: Txt,
  taxaAdm: z.int().nullable(),
  inquilino: Txt,
  numero: Txt,
  competencia: Txt,
  vencimento: Txt,
  linhas: z
    .array(
      z.strictObject({ vencimento: Txt, historico: Txt, bruto: Centavos, participacao: Txt, debito: Centavos, credito: Centavos }),
    )
    .max(500),
  pago: Centavos,
});
// Cópia do contrato no "Avisar um problema" (src/copia.ts): o que foi lido, sem nome, CPF/CNPJ, conta, endereço nem
// arquivo. Proprietários viram "Proprietário A/B…" (mesmo apelido = mesma pessoa). Leva valores (decidido 02/12/2026).
export const CopiaContrato = z.strictObject({
  contrato: Txt,
  recibos: z
    .array(
      z.strictObject({
        pagina: z.int(),
        vencimento: Txt,
        pago: Centavos,
        linhas: z.array(z.strictObject({ vencimento: Txt, historico: Txt, debito: Centavos, credito: Centavos })).max(500),
      }),
    )
    .max(50),
  extratos: z
    .array(
      z.strictObject({
        proprietario: z.string().regex(/^Proprietário [A-Z]{1,2}$/),
        naTela: z.enum(["na conferência", "excluído", "represado"]),
        pagina: z.int(),
        numero: Txt,
        competencia: Txt,
        vencimento: Txt,
        situacao: Txt,
        taxaAdm: z.int().nullable(),
        pago: Centavos,
        linhas: z
          .array(z.strictObject({ vencimento: Txt, historico: Txt, bruto: Centavos, participacao: Txt, debito: Centavos, credito: Centavos }))
          .max(500),
      }),
    )
    .max(50),
});
export type CopiaContrato = z.infer<typeof CopiaContrato>;
export const PedidoGuardar = z
  .strictObject({ recibos: z.array(Recibo).max(2000), repasses: z.array(Repasse).max(2000) })
  .refine((p) => p.recibos.length + p.repasses.length > 0, "vazio");
export type PedidoGuardar = z.infer<typeof PedidoGuardar>;
export const PedidoApagar = z.strictObject({ ids: z.array(z.int().positive()).min(1).max(4000) });
export type PedidoApagar = z.infer<typeof PedidoApagar>;
// Pedido de apagar (vai como link assinado ao Telegram): os ids viajam na URL, então o limite é menor.
export const PedidoPedirApagar = z.strictObject({ ids: z.array(z.int().positive()).min(1).max(300) });
export const PedidoApagarPeloLink = z.strictObject({ token: z.string().min(1).max(8000) });
export type Represado =
  | { id: number; tipo: "recibo"; dados: z.infer<typeof Recibo> }
  | { id: number; tipo: "repasse"; dados: z.infer<typeof Repasse> };

// Conferência do dia compartilhada (worker/conferencia.ts): só os dados lidos e as decisões da tela, nunca o PDF.
const Ids = z.array(Txt).max(4000);
export const BaseConferencia = z.strictObject({
  recibos: z.array(Recibo).max(2000),
  repasses: z.array(Repasse).max(2000),
  anteriores: z.array(Repasse).max(2000),
});
export type BaseConferencia = z.infer<typeof BaseConferencia>;
export const DecisoesConferencia = z.strictObject({
  removidos: Ids,
  liberados: Ids,
  separados: z.array(Repasse).max(2000),
  aceitos: Ids,
  escolhas: z.record(Txt, z.enum(["ITAÚ", "BRADESCO"])),
  manuais: z.array(z.strictObject({ conta: z.enum(["ITAÚ", "BRADESCO"]), valor: Centavos })).max(500),
});
export type DecisoesConferencia = z.infer<typeof DecisoesConferencia>;
export const AcaoConferencia = z.enum([
  "conferiu",
  "analisou_de_novo",
  "excluiu",
  "restaurou",
  "liberou_ja_pago",
  "desfez_liberacao",
  "aceitou",
  "desfez_aceite",
  "trocou_conta",
  "lancou_manual",
  "tirou_manual",
]);
export type AcaoConferencia = z.infer<typeof AcaoConferencia>;
// Log sem nome, CPF, conta nem valor: só dígitos (vários números separados por vírgula).
const Numeros = z.string().regex(/^[0-9, ]{0,4000}$/);
export const ItemLog = z.strictObject({ acao: AcaoConferencia, contrato: Numeros, extrato: Numeros });
export type ItemLog = z.infer<typeof ItemLog>;
export const PedidoConferencia = z.strictObject({
  /** null = ainda não há conferência no banco (cria). */
  versao: z.int().positive().nullable(),
  /** Só quando os dados lidos mudaram (conferir / analisar de novo); senão o banco mantém. */
  base: BaseConferencia.optional(),
  decisoes: DecisoesConferencia,
  acoes: z.array(ItemLog).max(100),
});
export type PedidoConferencia = z.infer<typeof PedidoConferencia>;
/** "Concluir conferência": a versão que a tela tem (se a outra pessoa mudou depois, recusa). */
export const PedidoConcluir = z.strictObject({ versao: z.int().positive() });
/** Conferência concluída no dia (só o administrador vê, até a meia-noite). */
export type ConferenciaConcluida = { id: number; concluida_por: string; concluida_em: string; base: BaseConferencia; decisoes: DecisoesConferencia };
export type Conferencia = { versao: number; base: BaseConferencia; decisoes: DecisoesConferencia };

// Alertas no Telegram (worker/alerta.ts): sinais de bug no app, não divergência de contrato. Nunca nome, CPF, conta
// nem valor: só categoria, números de contrato/extrato e um detalhe curto.
export const CategoriaAlerta = z.enum(["extrato_perdido", "extrato_repetido", "soma_nido", "leitura", "inesperado", "erro_tela"]);
export type CategoriaAlerta = z.infer<typeof CategoriaAlerta>;
/** O que aconteceu, no Telegram e no quadro "Possível erro no app" da tela. */
export const O_QUE: Record<CategoriaAlerta, string> = {
  extrato_perdido: "Extrato lido que não ficou na soma nem em nenhum quadro de fora da soma",
  extrato_repetido: "Extrato contado em mais de um lugar",
  soma_nido: "Total do lote no NIDO diferente da soma do app, sem nada que explique",
  leitura: "PDF recusado: a contagem de extratos não bateu com a leitura",
  inesperado: "O app deu erro ao ler um PDF",
  erro_tela: "Erro inesperado na tela do app",
};
// Só números/códigos: o campo não serve para passar texto.
const Numero = z.string().regex(/^[0-9A-Za-z./-]{0,20}$/);
export const PedidoAlerta = z.discriminatedUnion("tipo", [
  z.strictObject({
    tipo: z.literal("automatico"),
    itens: z
      .array(z.strictObject({ categoria: CategoriaAlerta, contrato: Numero, extrato: Numero, detalhe: z.string().max(300) }))
      .min(1)
      .max(30),
  }),
  z.strictObject({ tipo: z.literal("manual"), contrato: Numero, texto: z.string().trim().min(1).max(1000), copia: CopiaContrato.optional() }),
  // Mensagem seguinte no chat do "Avisar um problema".
  z.strictObject({ tipo: z.literal("chat"), texto: z.string().trim().min(1).max(1000) }),
]);
/** Respostas do responsável no Telegram às mensagens desta aba (ids das mensagens enviadas pelo bot). */
export const PedidoRespostas = z.strictObject({ ids: z.array(z.number().int().positive()).min(1).max(100) });
/** Mensagens de uma conversa no Telegram com a assinatura do Worker (só assim podem ser apagadas). */
export const Selado = z.strictObject({ ids: z.array(z.number().int().positive()).min(1).max(100), selo: z.string().max(100) });
export type Selado = z.infer<typeof Selado>;
export type RespostaChat = { id: number; texto: string; quando: number; selado: Selado };
/** Encerrar o chamado: apaga as mensagens no Telegram; `avisar` quando foi a pessoa que encerrou. */
export const PedidoEncerrar = z.strictObject({ grupos: z.array(Selado).min(1).max(200), avisar: z.boolean() });
export type PedidoEncerrar = z.infer<typeof PedidoEncerrar>;
export type PedidoAlerta = z.infer<typeof PedidoAlerta>;
export type ItemAlerta = Extract<PedidoAlerta, { tipo: "automatico" }>["itens"][number];

// Área do administrador (worker/admin.ts). Senha: mínimo 8 caracteres (o Supabase pode exigir mais).
const IdUsuaria = z.uuid();
const Senha = z.string().min(8).max(72);
export const PedidoNovaUsuaria = z.strictObject({ email: z.email().max(200).transform((e) => e.toLowerCase()), senha: Senha });
export type PedidoNovaUsuaria = z.infer<typeof PedidoNovaUsuaria>;
export const PedidoUsuaria = z.strictObject({ id: IdUsuaria });
export type PedidoUsuaria = z.infer<typeof PedidoUsuaria>;
export const PedidoSenha = z.strictObject({ id: IdUsuaria, senha: Senha });
export type PedidoSenha = z.infer<typeof PedidoSenha>;
/** Páginas que os grupos de acesso liberam (a página Administrador é só dos administradores). */
export const PAGINAS = ["juntar", "um", "geral", "represados", "calendario", "areas"] as const;
export type Pagina = (typeof PAGINAS)[number];
const Paginas = z.array(z.enum(PAGINAS)).max(PAGINAS.length).transform((l) => [...new Set(l)]);
const NomeGrupo = z.string().trim().min(1).max(60);
export const PedidoGrupo = z.strictObject({ nome: NomeGrupo, paginas: Paginas });
export type PedidoGrupo = z.infer<typeof PedidoGrupo>;
export const PedidoMudarGrupo = z.strictObject({ id: z.uuid(), nome: NomeGrupo, paginas: Paginas });
export type PedidoMudarGrupo = z.infer<typeof PedidoMudarGrupo>;
// `paginas`: páginas exclusivas da pessoa, fora dos grupos (somam com as dos grupos).
export const PedidoGruposDaUsuaria = z.strictObject({ id: IdUsuaria, grupos: z.array(z.uuid()).max(50).transform((l) => [...new Set(l)]), paginas: Paginas.default([]) });
export type PedidoGruposDaUsuaria = z.infer<typeof PedidoGruposDaUsuaria>;
export const PedidoMinhaSenha = z.strictObject({ senha: Senha });
export const PedidoAdmin = z.strictObject({ id: IdUsuaria, admin: z.boolean() });
export type PedidoAdmin = z.infer<typeof PedidoAdmin>;
// Limpar o banco pela página Administrador (só principal e masters): pelo menos uma das duas.
export const PedidoLimpar = z
  .strictObject({ conferencia: z.boolean(), represados: z.boolean() })
  .refine((p) => p.conferencia || p.represados);
export type PedidoLimpar = z.infer<typeof PedidoLimpar>;

// Calendário de contas (worker/contas.ts). Datas "AAAA-MM-DD", meses "AAAA-MM", valores em centavos.
const DataIso = z.string().refine((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "data inválida");
const ValorConta = z.number().int().min(0).max(100_000_000_000);
export const ContaNova = z.strictObject({ nome: z.string().trim().min(1).max(120), descricao: z.string().trim().max(500).default(""), cor: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).default(""), valor: ValorConta, vencimento: DataIso, mensal: z.boolean(), parcelas: z.number().int().min(0).max(360).default(0) }); // parcelas > 0 só com mensal: repete só essa quantidade de meses
export type ContaNova = z.infer<typeof ContaNova>;
/** Por mês: o valor daquele mês, o dia do vencimento quando muda (conta que vem 1 ou 2 dias antes ou depois) e se foi paga. */
const MesDaConta = z.strictObject({ valor: ValorConta.optional(), dia: z.number().int().min(1).max(31).optional(), paga: z.boolean().optional() });
export const Conta = ContaNova.extend({
  id: z.uuid(),
  meses: z.record(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), MesDaConta).refine((m) => Object.keys(m).length <= 1200, "meses demais"),
});
export type Conta = z.infer<typeof Conta>;
export const PedidoContas = z.strictObject({ contas: z.array(ContaNova).min(1).max(500) });

export type CodigoErro =
  | "falha_banco"
  | "usuaria_recusada"
  | "nome_repetido"
  | "sem_permissao"
  | "captcha_invalido"
  | "codigo_invalido"
  | "falha_email"
  | "conferencia_mudou"
  | "falha_alerta"
  | "nao_autenticado"
  | "credenciais_invalidas"
  | "requisicao_invalida"
  | "texto_muito_extenso"
  | "limite_requisicoes"
  | "timeout"
  | "falha_ia"
  | "resposta_invalida"
  | "interno";

export type RespostaErro = { erro: CodigoErro };
