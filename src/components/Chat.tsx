import { useEffect, useRef, useState } from "react";
import { abrirConversa, enviarArquivo, enviarMensagem, listarConversas, listarUsuarias, type Usuaria } from "../api";
import { useAvisos, type Aviso } from "../alerta";
import { MAX_BYTES_ARQUIVO_CHAT, O_QUE, type ConversaChat, type CopiaContrato, type MensagemChat } from "../../shared/contrato";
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

type Anexo = { blob: Blob; url: string; tipo: "imagem" | "audio" };
const LIMITE_GRAVACAO = 5 * 60;

/** Grava pelo microfone (até 5 min) e entrega o áudio pronto. */
function Gravador({ aoGravar, aoErro }: { aoGravar: (b: Blob) => void; aoErro: (m: string) => void }) {
  const gravador = useRef<MediaRecorder | null>(null);
  const desmontado = useRef(false);
  const [segundos, setSegundos] = useState<number | null>(null);
  const gravando = segundos !== null;
  const soltar = () => gravador.current?.stream.getTracks().forEach((t) => t.stop());
  useEffect(() => {
    desmontado.current = false;
    return () => {
      desmontado.current = true;
      soltar(); // janela fechada no meio: o microfone desliga e nada é enviado
    };
  }, []);
  useEffect(() => {
    if (!gravando) return;
    const timer = window.setInterval(() => setSegundos((s) => (s ?? 0) + 1), 1000);
    return () => clearInterval(timer);
  }, [gravando]);
  useEffect(() => {
    if (segundos === LIMITE_GRAVACAO) gravador.current?.stop();
  }, [segundos]);

  const comecar = async () => {
    try {
      const som = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Os dois primeiros viram mensagem de voz no Telegram; webm vai como arquivo.
      const mimeType = ["audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
      const g = new MediaRecorder(som, { mimeType, audioBitsPerSecond: 48_000 });
      const partes: Blob[] = [];
      g.ondataavailable = (e) => partes.push(e.data);
      g.onstop = () => {
        soltar();
        if (desmontado.current) return;
        setSegundos(null);
        aoGravar(new Blob(partes, { type: g.mimeType }));
      };
      gravador.current = g;
      if (desmontado.current) return soltar();
      g.start();
      setSegundos(0);
    } catch {
      aoErro("Não foi possível usar o microfone. Veja se ele está ligado e permitido para este site no navegador.");
    }
  };
  return (
    <button type="button" className="botao botao--secundario" onClick={() => (gravando ? gravador.current?.stop() : comecar())}>
      {gravando ? `Parar gravação (${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")})` : "Gravar áudio"}
    </button>
  );
}

/** Imagem ou áudio de uma mensagem, buscado no Telegram pelo Worker só quando aparece na tela (ou ao tocar). */
function Arquivo({ m }: { m: MensagemChat }) {
  const [falhou, setFalhou] = useState(false);
  const url = `/api/chat/arquivo?id=${m.id}`;
  if (falhou) return <p className="caso__meta">{m.arquivo === "imagem" ? "A imagem" : "O áudio"} não abriu. O arquivo pode não estar mais no Telegram.</p>;
  return m.arquivo === "imagem" ? (
    <a href={url} target="_blank" rel="noreferrer">
      <img className="chat__imagem" src={url} loading="lazy" alt="Imagem enviada no chat (abre em outra aba)" onError={() => setFalhou(true)} />
    </a>
  ) : (
    <audio className="chat__audio" src={url} controls preload="none" onError={() => setFalhou(true)} />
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
  const [anexo, setAnexo] = useState<Anexo | null>(null);
  const seletor = useRef<HTMLInputElement>(null);
  useEffect(() => () => void (anexo && URL.revokeObjectURL(anexo.url)), [anexo]);
  const anexar = (blob: Blob | undefined, tipo: Anexo["tipo"]) => {
    if (!blob) return;
    if (tipo === "imagem" && !/^image\/(png|jpeg|webp)$/.test(blob.type)) return setErro("Envie só imagem PNG, JPG ou WebP.");
    if (blob.size > MAX_BYTES_ARQUIVO_CHAT) return setErro("O arquivo passa de 10 MB.");
    setErro("");
    setAnexo({ blob, tipo, url: URL.createObjectURL(blob) });
  };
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
    if (enviando || (!texto.trim() && !anexo)) return;
    setEnviando(true);
    try {
      // Texto e arquivo são duas mensagens: se o arquivo falhar, o texto já foi e o arquivo continua aqui para tentar de novo.
      if (texto.trim()) {
        await enviarMensagem(avisando && contrato.trim() ? `Contrato: ${contrato.trim()}\n${texto}` : texto, pessoa, copia);
        setTexto("");
        setContrato("");
        setAvisando(false);
      }
      if (anexo) await enviarArquivo(anexo.blob, pessoa);
      setAnexo(null);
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
            {m.arquivo && <Arquivo m={m} />}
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
        <textarea ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} rows={avisando ? 6 : 3} required={!anexo}
          onPaste={(e) => {
            const imagem = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
            if (!imagem) return;
            e.preventDefault();
            anexar(imagem, "imagem");
          }}
        />
      </label>
      {copia && (
        <p className="janela__nota">
          Vai junto, só para o Telegram do responsável, uma cópia dos dados lidos do contrato {copia.contrato} ({copia.recibos.length} recibo(s),{" "}
          {copia.extratos.length} extrato(s)): lançamentos e valores, sem nome, CPF/CNPJ, conta nem endereço.
        </p>
      )}
      {anexo && (
        <div className="janela__nota chat__anexo">
          {anexo.tipo === "imagem" ? <img className="chat__imagem" src={anexo.url} alt="Imagem a enviar" /> : <audio className="chat__audio" src={anexo.url} controls />}
          <p>
            Antes de enviar, confira se {anexo.tipo === "imagem" ? "a imagem não mostra" : "o áudio não fala"} nome de cliente, CPF nem dados de conta. O arquivo vai para o
            Telegram do responsável e fica lá.
          </p>
          <button type="button" className="botao botao--texto" disabled={enviando} onClick={() => setAnexo(null)}>
            Tirar {anexo.tipo === "imagem" ? "a imagem" : "o áudio"}
          </button>
        </div>
      )}
      <div className="acoes janela__acoes">
        {!anexo && (
          <>
            <input
              ref={seletor}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                anexar(e.target.files?.[0], "imagem");
                e.target.value = "";
              }}
            />
            <button type="button" className="botao botao--secundario" onClick={() => seletor.current?.click()}>
              Anexar imagem
            </button>
            <Gravador aoGravar={(b) => anexar(b, "audio")} aoErro={setErro} />
          </>
        )}
        <button type="submit" className="botao" disabled={enviando || (!anexo && (!texto.trim() || texto === rascunho))}>
          {enviando ? "Enviando…" : "Enviar"}
        </button>
      </div>
    </form>
  );
}
