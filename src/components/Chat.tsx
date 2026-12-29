import { useEffect, useRef, useState } from "react";
import { abrirConversa, enviarMensagem, listarConversas, listarUsuarias, type Usuaria } from "../api";
import { useAvisos, type Aviso } from "../alerta";
import { O_QUE, type ConversaChat, type CopiaContrato, type MensagemChat } from "../../shared/contrato";
import { Janela } from "./Janela";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Chama `buscar` agora e a cada 10 s, só com a aba à vista. */
function useBusca(buscar: () => void) {
  useEffect(() => {
    buscar();
    const timer = window.setInterval(() => document.visibilityState === "visible" && buscar(), 10_000);
    return () => clearInterval(timer);
  }, []);
}

/** Começo da mensagem do "Avisar um problema": a página e o que o app já detectou; a pessoa completa e envia. */
function rascunhoDoProblema(pagina: string, avisos: Aviso[]): string {
  const detectado = avisos.slice(0, 3).map((a) => `- ${O_QUE[a.categoria]}${a.contrato && ` (contrato ${a.contrato}${a.extrato && `, extrato ${a.extrato}`})`}`);
  return [`Problema na página ${pagina}.`, ...(detectado.length ? ["O app detectou:", ...detectado] : []), "O que aconteceu: "].join("\n");
}

type Copiar = (contrato: string) => CopiaContrato | null;

/**
 * Botões "Chat" e "Avisar um problema" do topo. A pessoa fala com a administração (as mensagens vão também ao Telegram do
 * responsável); administradores escolhem com quem falar. "Avisar um problema" abre a própria conversa com a mensagem começada.
 * `copiar`: cópia sem dados pessoais do contrato na conferência em tela (null se ele não está nela).
 */
export function Chat({ eu, admin, novas, pagina, copiar, aoLer }: { eu: string; admin: boolean; novas: number; pagina: string; copiar: Copiar; aoLer: () => void }) {
  const avisos = useAvisos();
  const [aberto, setAberto] = useState(false);
  // Rascunho do "Avisar um problema"; null = aberto pelo botão "Chat".
  const [problema, setProblema] = useState<string | null>(null);
  const [com, setCom] = useState<Usuaria | null>(null);
  return (
    <>
      <button type="button" className="botao botao--pequeno botao--avisar" onClick={() => setAberto(true)}>
        Chat{novas > 0 && ` (${novas} ${novas === 1 ? "nova" : "novas"})`}
      </button>
      <button
        type="button"
        className="botao botao--pequeno botao--avisar"
        onClick={() => {
          setProblema(rascunhoDoProblema(pagina, avisos));
          setAberto(true);
        }}
      >
        Avisar um problema
      </button>
      {aberto && (
        <Janela
          titulo={com ? com.email : admin && problema === null ? "Chat com as pessoas" : "Chat com a administração"}
          aoFechar={() => {
            setAberto(false);
            setCom(null);
            setProblema(null);
            aoLer();
          }}
        >
          {admin && !com && problema === null ? (
            <Pessoas aoEscolher={setCom} />
          ) : (
            <>
              {com && (
                <button type="button" className="botao botao--texto" onClick={() => setCom(null)}>
                  Voltar para as pessoas
                </button>
              )}
              <Conversa eu={eu} pessoa={com?.id} respondendo={!!com && com.email !== eu} rascunho={problema} copiar={copiar} />
            </>
          )}
        </Janela>
      )}
    </>
  );
}

function Pessoas({ aoEscolher }: { aoEscolher: (u: Usuaria) => void }) {
  const [contas, setContas] = useState<Usuaria[] | null>(null);
  const [conversas, setConversas] = useState<ConversaChat[]>([]);
  const [erro, setErro] = useState("");
  useEffect(() => {
    listarUsuarias().then(setContas, (e: Error) => setErro(e.message));
  }, []);
  useBusca(() => listarConversas().then(setConversas, (e: Error) => setErro(e.message)));

  const posicao = (u: Usuaria) => {
    const i = conversas.findIndex((c) => c.pessoa === u.id);
    return i < 0 ? Infinity : i;
  };
  // Contas comuns, e administradores que avisaram um problema. Conversa mais recente primeiro.
  const lista = (contas ?? [])
    .filter((u) => (!u.admin && !u.principal) || posicao(u) < Infinity)
    .sort((a, b) => (posicao(a) === posicao(b) ? a.email.localeCompare(b.email) : posicao(a) - posicao(b)));
  return (
    <>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {!contas && !erro && <p className="caso__meta">Buscando as pessoas…</p>}
      {contas && !lista.length && <p className="caso__meta">Ainda não há contas além das de administrador.</p>}
      <div className="janela__lista">
        {lista.map((u) => {
          const n = conversas.find((c) => c.pessoa === u.id)?.novas ?? 0;
          return (
            <button key={u.id} type="button" className="botao botao--secundario chat__pessoa" onClick={() => aoEscolher(u)}>
              {u.email}
              {n > 0 && <span className="selo selo--manual">{n === 1 ? "1 nova" : `${n} novas`}</span>}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** `respondendo`: administrador na conversa de outra pessoa. */
function Conversa({ eu, pessoa, respondendo, rascunho, copiar }: { eu: string; pessoa?: string; respondendo: boolean; rascunho: string | null; copiar: Copiar }) {
  const fim = useRef<HTMLDivElement>(null);
  const [mensagens, setMensagens] = useState<MensagemChat[] | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const [texto, setTexto] = useState(rascunho ?? "");
  const [avisando, setAvisando] = useState(rascunho !== null);
  const [contrato, setContrato] = useState("");
  const copia = avisando && contrato.trim() ? copiar(contrato.trim()) : null;
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const buscar = () =>
    abrirConversa(pessoa).then(
      (m) => {
        setMensagens(m);
        setErro("");
      },
      (e: Error) => setErro(e.message),
    );
  useBusca(buscar);
  const ultima = mensagens?.at(-1)?.id;
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [ultima]);

  // "Avisar um problema": o cursor já fica no fim do que está escrito.
  useEffect(() => {
    if (rascunho === null) return;
    campo.current?.focus();
    campo.current?.setSelectionRange(rascunho.length, rascunho.length);
  }, []);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviando || !texto.trim()) return;
    setEnviando(true);
    try {
      await enviarMensagem(avisando && contrato.trim() ? `Contrato: ${contrato.trim()}\n${texto}` : texto, pessoa, copia);
      setTexto("");
      setContrato("");
      setAvisando(false);
      await buscar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setEnviando(false);
  };

  // Quem responde pelo Telegram na própria conversa aparece do lado da administração.
  const minha = (m: MensagemChat) => m.autor === eu && m.de_admin === respondendo;
  return (
    <form onSubmit={enviar} className="janela__form">
      <p className="janela__nota">
        {respondendo
          ? "Todos os administradores leem esta conversa. "
          : "Todos os administradores leem esta conversa, e as suas mensagens vão também para o Telegram do responsável. "}
        Não escreva nome de cliente, CPF nem dados de conta. No app, as mensagens são apagadas depois de 7 dias.
      </p>
      <div className="chat" aria-live="polite">
        {!mensagens && !erro && <p className="caso__meta">Buscando as mensagens…</p>}
        {mensagens?.length === 0 && <p className="caso__meta">Nenhuma mensagem nos últimos 7 dias.</p>}
        {mensagens?.map((m) => (
          <div key={m.id} className={`chat__msg ${minha(m) ? "chat__msg--minha" : ""}`}>
            <span className="chat__quem">
              {minha(m) ? "Você" : m.autor.split("@")[0]}
              {m.de_admin && !minha(m) && " (administração)"} · {quando(m.criada_em)}
            </span>
            {m.texto}
          </div>
        ))}
        <div ref={fim} />
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {avisando && (
        <label className="campo campo--curto">
          Contrato (opcional)
          <input value={contrato} onChange={(e) => setContrato(e.target.value.replace(/[^0-9A-Za-z./-]/g, ""))} maxLength={20} inputMode="numeric" placeholder="Ex.: 14481" />
        </label>
      )}
      <label className="campo">
        Mensagem
        <textarea ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} rows={avisando ? 6 : 3} required />
      </label>
      {copia && (
        <p className="janela__nota">
          Vai junto, só para o Telegram do responsável, uma cópia dos dados lidos do contrato {copia.contrato} ({copia.recibos.length} recibo(s),{" "}
          {copia.extratos.length} extrato(s)): lançamentos e valores, sem nome, CPF/CNPJ, conta nem endereço.
        </p>
      )}
      <div className="acoes janela__acoes">
        <button type="submit" className="botao" disabled={enviando || !texto.trim() || texto === rascunho}>
          {enviando ? "Enviando…" : "Enviar"}
        </button>
      </div>
    </form>
  );
}
