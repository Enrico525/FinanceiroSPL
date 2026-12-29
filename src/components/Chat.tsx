import { useEffect, useRef, useState } from "react";
import { abrirConversa, enviarMensagem, listarConversas, listarUsuarias, type Usuaria } from "../api";
import type { ConversaChat, MensagemChat } from "../../shared/contrato";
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

/** Botão "Chat" do topo: a pessoa fala com a administração; administradores escolhem com quem falar. */
export function Chat({ eu, admin, novas, aoLer }: { eu: string; admin: boolean; novas: number; aoLer: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [com, setCom] = useState<Usuaria | null>(null);
  return (
    <>
      <button type="button" className="botao botao--pequeno botao--avisar" onClick={() => setAberto(true)}>
        Chat{novas > 0 && ` (${novas} ${novas === 1 ? "nova" : "novas"})`}
      </button>
      {aberto && (
        <Janela
          titulo={com ? com.email : admin ? "Chat com as pessoas" : "Chat com a administração"}
          aoFechar={() => {
            setAberto(false);
            setCom(null);
            aoLer();
          }}
        >
          {admin && !com ? (
            <Pessoas aoEscolher={setCom} />
          ) : (
            <>
              {com && (
                <button type="button" className="botao botao--texto" onClick={() => setCom(null)}>
                  Voltar para as pessoas
                </button>
              )}
              <Conversa eu={eu} pessoa={com?.id} podeEscrever={!com?.admin && !com?.principal} />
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
  // Contas comuns, e quem virou administrador mas ainda tem mensagens. Conversa mais recente primeiro.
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

function Conversa({ eu, pessoa, podeEscrever }: { eu: string; pessoa?: string; podeEscrever: boolean }) {
  const fim = useRef<HTMLDivElement>(null);
  const [mensagens, setMensagens] = useState<MensagemChat[] | null>(null);
  const [texto, setTexto] = useState("");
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

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviando || !texto.trim()) return;
    setEnviando(true);
    try {
      await enviarMensagem(texto, pessoa);
      setTexto("");
      await buscar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setEnviando(false);
  };

  return (
    <form onSubmit={enviar} className="janela__form">
      <p className="janela__nota">
        Todos os administradores leem esta conversa. Não escreva CPF nem dados de conta. As mensagens são apagadas depois de 7 dias.
      </p>
      <div className="chat" aria-live="polite">
        {!mensagens && !erro && <p className="caso__meta">Buscando as mensagens…</p>}
        {mensagens?.length === 0 && <p className="caso__meta">Nenhuma mensagem nos últimos 7 dias.</p>}
        {mensagens?.map((m) => (
          <div key={m.id} className={`chat__msg ${m.autor === eu ? "chat__msg--minha" : ""}`}>
            <span className="chat__quem">
              {m.autor === eu ? "Você" : m.autor.split("@")[0]}
              {m.de_admin && m.autor !== eu && " (administração)"} · {quando(m.criada_em)}
            </span>
            {m.texto}
          </div>
        ))}
        <div ref={fim} />
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {podeEscrever ? (
        <>
          <label className="campo">
            Mensagem
            <textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} rows={3} required />
          </label>
          <div className="acoes janela__acoes">
            <button type="submit" className="botao" disabled={enviando || !texto.trim()}>
              {enviando ? "Enviando…" : "Enviar"}
            </button>
          </div>
        </>
      ) : (
        <p className="caso__meta">Esta conta agora é de administrador: a conversa fica só para leitura.</p>
      )}
    </form>
  );
}
