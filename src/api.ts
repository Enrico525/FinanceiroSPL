import type { CopiaContrato, ConversaChat, MensagemChat, Conta, ContaNova, Pagina, CodigoErro, Conferencia, ConferenciaConcluida, PedidoAlerta, RespostaChat, Selado, PedidoConferencia, PedidoGuardar, Represado } from "../shared/contrato";

const MENSAGENS: Record<CodigoErro, string> = {
  nao_autenticado: "Sua sessão terminou. Recarregue a página para entrar novamente.",
  credenciais_invalidas: "E-mail ou senha incorretos.",
  requisicao_invalida: "A solicitação não pôde ser processada. Tente novamente.",
  texto_muito_extenso: "Os documentos têm texto demais para uma única análise.",
  limite_requisicoes: "Muitas tentativas em pouco tempo. Aguarde um minuto e tente novamente.",
  falha_banco: "Não foi possível acessar o banco de dados. Tente novamente.",
  codigo_invalido: "Código errado ou vencido. Confira o e-mail ou entre de novo para receber outro.",
  falha_email: "Não foi possível mandar o código para o seu e-mail. Tente de novo em alguns minutos.",
  captcha_invalido: "A verificação de segurança (captcha) não passou. Espere o ✓ aparecer e tente de novo.",
  usuaria_recusada: "O Supabase recusou: e-mail já cadastrado ou senha fraca demais.",
  nome_repetido: "Já existe um grupo com esse nome.",
  sem_permissao: "Seu acesso não libera esta página. Fale com o administrador.",
  conferencia_mudou: "A outra pessoa mudou a conferência ao mesmo tempo. A tela foi atualizada: repita o último clique.",
  falha_alerta: "Não foi possível falar com o Telegram. Tente novamente em alguns minutos.",
  arquivo_recusado: "Arquivo não aceito. Envie imagem PNG, JPG ou WebP, ou áudio, de até 10 MB.",
  interno: "Ocorreu um erro inesperado. Tente novamente.",
};

export class ErroApi extends Error {
  constructor(
    message: string,
    readonly codigo?: CodigoErro,
  ) {
    super(message);
  }
}

export const SESSAO_ENCERRADA = "sessao-encerrada";

const DO_APP = { "Content-Type": "application/json", "X-Requested-With": "plataforma-financeira" };

async function chamar<T>(caminho: string, init?: RequestInit): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(caminho, { ...init, credentials: "same-origin", cache: "no-store" });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ErroApi("Sem conexão com o servidor. Verifique sua internet.");
  }
  if (resposta.ok) return resposta.json() as Promise<T>;
  const corpo = (await resposta.json().catch(() => null)) as { erro?: CodigoErro } | null;
  // Sessão caiu no meio do uso (expirou, "Deslogar" do administrador, conta apagada): o App volta para o login.
  if (corpo?.erro === "nao_autenticado") window.dispatchEvent(new Event(SESSAO_ENCERRADA));
  throw new ErroApi(MENSAGENS[corpo?.erro ?? "interno"] ?? MENSAGENS.interno, corpo?.erro);
}

export const buscarUsuario = () => chamar<{ usuario: string; desenvolvimento: boolean; admin?: boolean; principal?: boolean; master?: boolean; trocarSenha?: boolean; paginas: Pagina[]; chatNovas: number }>("/api/eu");
/** A própria pessoa troca a senha (obrigatório no primeiro acesso). */
export const trocarMinhaSenha = (senha: string) =>
  chamar<{ ok: true }>("/api/minha-senha", { method: "POST", headers: DO_APP, body: JSON.stringify({ senha }) });

export const entrar = (email: string, senha: string, captcha: string) =>
  chamar<{ usuario: string } | { codigo: true }>("/auth/entrar", { method: "POST", headers: DO_APP, body: JSON.stringify({ email, senha, captcha }) });

/** Segundo passo do login: o código que chegou no e-mail. */
export const confirmarCodigo = (codigo: string, confiar: boolean) =>
  chamar<{ usuario: string }>("/auth/codigo", { method: "POST", headers: DO_APP, body: JSON.stringify({ codigo, confiar }) });

export const sair = () => chamar<{ ok: true }>("/auth/sair", { method: "POST", headers: DO_APP, body: "{}" });

/** `grupos`: nome → grupo dos proprietários partilhados (mesmo grupo = uma caixa só). */
/** `somaCaucao`: nomes cuja caixa soma o depósito caução no valor e no Total a repassar do relatório. */
export type Represados = { itens: Represado[]; nomes: string[]; grupos: Record<string, string>; somaCaucao?: string[]; semAvisoBanco?: string[] };
export const listarRepresados = () => chamar<Represados>("/api/represados");

export const guardarRepresados = (pedido: PedidoGuardar) =>
  chamar<{ ok: true }>("/api/represados", { method: "POST", headers: DO_APP, body: JSON.stringify(pedido) });

export const apagarRepresados = (ids: number[]) =>
  chamar<{ ok: true }>("/api/represados/apagar", { method: "POST", headers: DO_APP, body: JSON.stringify({ ids }) });
/** Manda ao Telegram do responsável o pedido de apagar esses documentos (com o link para confirmar no app). */
export const pedirApagarRepresados = (ids: number[]) =>
  chamar<{ ok: true }>("/api/represados/pedir-apagar", { method: "POST", headers: DO_APP, body: JSON.stringify({ ids }) });
/** Só o principal e os masters: apaga o que o link do Telegram pede (o Worker confere a assinatura). */
export const apagarPeloLink = (token: string) =>
  chamar<{ ok: true }>("/api/admin/apagar-pedido", { method: "POST", headers: DO_APP, body: JSON.stringify({ token }) });

/** Alerta no Telegram do responsável (automático, de regra, ou "Avisar um problema"). */
export const enviarAlerta = (pedido: PedidoAlerta) =>
  chamar<{ ok: true; mensagem: number | null; selado: Selado | null }>("/api/alerta", { method: "POST", headers: DO_APP, body: JSON.stringify(pedido) });
/** Respostas do responsável (Telegram) às mensagens desta aba no chat do "Avisar um problema". */
export const buscarRespostas = (ids: number[]) =>
  chamar<{ respostas: RespostaChat[]; fechado: Selado | null }>("/api/alerta/respostas", { method: "POST", headers: DO_APP, body: JSON.stringify({ ids }) });
/** Encerra o chamado: apaga as mensagens dele no Telegram (`avisar`: foi a pessoa que encerrou). */
export const encerrarChamado = (grupos: Selado[], avisar: boolean) =>
  chamar<{ ok: true }>("/api/alerta/encerrar", { method: "POST", headers: DO_APP, body: JSON.stringify({ grupos, avisar }) });

/** Conferência do dia compartilhada. Com `versao`, o Worker responde `{ mesma: true }` se nada mudou. */
export const lerConferencia = (versao: number | null) =>
  chamar<{ mesma: true } | { conferencia: Conferencia | null }>(`/api/conferencia${versao ? `?versao=${versao}` : ""}`);

/** "Concluir conferência": a do banco vai para as concluídas do dia (o administrador vê) e a tela fica livre. */
export const concluirConferencia = (versao: number) =>
  chamar<{ ok: true }>("/api/conferencia/concluir", { method: "POST", headers: DO_APP, body: JSON.stringify({ versao }) });
/** Só administradores: as conferências concluídas hoje, com os dados para baixar. */
export const listarConcluidas = () => chamar<ConferenciaConcluida[]>("/api/admin/conferencias");
/** Só administradores: cópias das caixas dos represados concluídas nos últimos 7 dias (sem decisões). */
export const listarRepresadosConcluidos = () => chamar<ConferenciaConcluida[]>("/api/admin/represados-concluidos");
/** Só administradores: a cópia volta para a página Represados (e sai da lista); devolve quantos documentos voltaram. */
export const devolverRepresados = (id: number) =>
  chamar<{ ok: true; devolvidos: number }>("/api/admin/represados-concluidos/devolver", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
export const salvarConferencia = (pedido: PedidoConferencia) =>
  chamar<{ versao: number }>("/api/conferencia", { method: "POST", headers: DO_APP, body: JSON.stringify(pedido) });


// Área do administrador (o principal do Secret ADMIN_EMAIL e as administradoras que ele nomeia; para as outras, o Worker responde 404).
export type Usuaria = { id: string; email: string; criada: string | null; ultimoAcesso: string | null; bloqueada: boolean; admin: boolean; master: boolean; principal?: boolean; grupos: string[]; paginas: Pagina[] };
export type Grupo = { id: string; nome: string; paginas: Pagina[] };
export const listarGrupos = () => chamar<Grupo[]>("/api/admin/grupos");
export const criarGrupo = (nome: string, paginas: Pagina[]) =>
  chamar<{ ok: true }>("/api/admin/grupos", { method: "POST", headers: DO_APP, body: JSON.stringify({ nome, paginas }) });
export const mudarGrupo = (g: Grupo) =>
  chamar<{ ok: true }>("/api/admin/grupos/mudar", { method: "POST", headers: DO_APP, body: JSON.stringify(g) });
export const apagarGrupo = (id: string) => chamar<{ ok: true }>("/api/admin/grupos/apagar", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
export const definirGrupos = (id: string, grupos: string[], paginas: Pagina[]) =>
  chamar<{ ok: true }>("/api/admin/usuarias/grupos", { method: "POST", headers: DO_APP, body: JSON.stringify({ id, grupos, paginas }) });
export type LinhaLog = { quando: string; acao: string; contrato: string | null; extrato: string | null; feito_por: string | null; tipo?: string | null; guardado_por?: string | null };
export const listarUsuarias = () => chamar<Usuaria[]>("/api/admin/usuarias");
export const criarUsuaria = (email: string, senha: string) =>
  chamar<{ ok: true; email: boolean }>("/api/admin/usuarias", { method: "POST", headers: DO_APP, body: JSON.stringify({ email, senha }) });
/** Reenvia o e-mail com o link do app para a conta escolhida. */
export const enviarLink = (id: string) =>
  chamar<{ ok: true; email: boolean }>("/api/admin/usuarias/link", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
export const trocarSenha = (id: string, senha: string) =>
  chamar<{ ok: true }>("/api/admin/usuarias/senha", { method: "POST", headers: DO_APP, body: JSON.stringify({ id, senha }) });
export const apagarUsuaria = (id: string) =>
  chamar<{ ok: true }>("/api/admin/usuarias/apagar", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
/** Só o administrador principal: derruba as sessões abertas de uma usuária, ou de todas menos a dele. */
export const deslogarUsuaria = (id: string) =>
  chamar<{ ok: true }>("/api/admin/usuarias/deslogar", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
export const deslogarTodas = () => chamar<{ ok: true }>("/api/admin/usuarias/deslogar-todas", { method: "POST", headers: DO_APP, body: "{}" });
/** Só o principal e os masters: apaga a conferência do dia e/ou todos os represados guardados. */
export const limparBanco = (conferencia: boolean, represados: boolean) =>
  chamar<{ ok: true }>("/api/admin/limpar", { method: "POST", headers: DO_APP, body: JSON.stringify({ conferencia, represados }) });
/** Só o administrador principal: dá ou tira a permissão de administradora. */
export const definirAdmin = (id: string, admin: boolean) =>
  chamar<{ ok: true }>("/api/admin/usuarias/admin", { method: "POST", headers: DO_APP, body: JSON.stringify({ id, admin }) });
/** Só o administrador principal: dá ou tira o adm master. */
export const definirMaster = (id: string, master: boolean) =>
  chamar<{ ok: true }>("/api/admin/usuarias/master", { method: "POST", headers: DO_APP, body: JSON.stringify({ id, admin: master }) });
export const lerLogs = () => chamar<{ conferencia: LinhaLog[]; represados: LinhaLog[] }>("/api/admin/logs");

// Chat com a administração. `pessoa` só vai quando é um administrador respondendo; sem ela, é a própria conversa.
export const listarConversas = () => chamar<ConversaChat[]>("/api/chat");
export const abrirConversa = (pessoa?: string) => chamar<MensagemChat[]>("/api/chat/abrir", { method: "POST", headers: DO_APP, body: JSON.stringify({ pessoa }) });
export const enviarMensagem = (texto: string, pessoa?: string, copia?: CopiaContrato | null) =>
  chamar<{ ok: true }>("/api/chat", { method: "POST", headers: DO_APP, body: JSON.stringify({ texto, pessoa, ...(copia && { copia }) }) });
/** Imagem ou áudio: vai ao Telegram do responsável, onde o arquivo fica. */
export const enviarArquivo = (arquivo: Blob, pessoa?: string) =>
  chamar<{ ok: true }>(`/api/chat/arquivo${pessoa ? `?pessoa=${pessoa}` : ""}`, { method: "POST", headers: { ...DO_APP, "Content-Type": "application/octet-stream" }, body: arquivo });

// Calendário de contas (só com a página liberada).
export const listarContas = () => chamar<Conta[]>("/api/contas");
export const criarContas = (contas: ContaNova[]) =>
  chamar<{ ok: true }>("/api/contas", { method: "POST", headers: DO_APP, body: JSON.stringify({ contas }) });
export const mudarConta = (conta: Conta) => chamar<{ ok: true }>("/api/contas/mudar", { method: "POST", headers: DO_APP, body: JSON.stringify(conta) });
export const apagarConta = (id: string) => chamar<{ ok: true }>("/api/contas/apagar", { method: "POST", headers: DO_APP, body: JSON.stringify({ id }) });
