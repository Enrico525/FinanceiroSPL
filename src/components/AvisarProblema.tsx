import { useEffect, useRef, useState } from "react";
import { buscarRespostas, enviarAlerta } from "../api";
import type { CopiaContrato } from "../../shared/contrato";

type Mensagem = { id: number; minha: boolean; texto: string; quando: number };

const hora = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * "Avisar um problema": a pessoa descreve o problema, a mensagem vai para o Telegram do responsável e a janela vira um
 * chat. As respostas dele no Telegram ("Responder" em cima da mensagem) aparecem aqui. A conversa fica só na memória
 * desta aba: fechar ou recarregar a aba apaga tudo.
 * `copiar`: cópia sem dados pessoais do contrato na conferência em tela (null se ele não está nela).
 */
export function AvisarProblema({ copiar }: { copiar: (contrato: string) => CopiaContrato | null }) {
  const janela = useRef<HTMLDialogElement>(null);
  const fim = useRef<HTMLDivElement>(null);
  const [aberta, setAberta] = useState(false);
  const [contrato, setContrato] = useState("");
  const [texto, setTexto] = useState("");
  const [estado, setEstado] = useState<{ enviando?: boolean; erro?: string }>({});
  const [conversa, setConversa] = useState<Mensagem[]>([]);
  // Ids das mensagens desta aba no Telegram: só as respostas a elas aparecem aqui.
  const ids = conversa.filter((m) => m.minha && m.id > 0).map((m) => m.id);
  const chave = ids.join(",");

  const abrir = () => {
    setEstado({});
    setAberta(true);
    janela.current?.showModal();
  };
  const fechar = () => {
    setAberta(false);
    janela.current?.close();
  };
  const copia = !conversa.length && contrato.trim() ? copiar(contrato.trim()) : null;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setEstado({ enviando: true });
    try {
      const { mensagem } = await enviarAlerta(
        conversa.length ? { tipo: "chat", texto } : { tipo: "manual", contrato: contrato.trim(), texto, ...(copia && { copia }) },
      );
      const inicio = !conversa.length && contrato.trim() ? `Contrato ${contrato.trim()}\n\n` : "";
      setConversa((c) => [...c, { id: mensagem ?? -Date.now(), minha: true, texto: inicio + texto.trim(), quando: Date.now() }]);
      setTexto("");
      setEstado({});
    } catch (e) {
      setEstado({ erro: (e as Error).message });
    }
  };

  // Com o chat aberto e a aba à vista, busca as respostas a cada 5 s.
  useEffect(() => {
    if (!aberta || !chave) return;
    const lista = chave.split(",").map(Number);
    const buscar = () =>
      document.visibilityState === "visible" &&
      buscarRespostas(lista).then(
        (rs) =>
          setConversa((c) => {
            const novas = rs.filter((r) => !c.some((m) => !m.minha && m.id === r.id));
            return novas.length ? [...c, ...novas.map((r) => ({ ...r, minha: false }))].sort((a, b) => a.quando - b.quando) : c;
          }),
        () => undefined,
      );
    buscar();
    const timer = window.setInterval(buscar, 5_000);
    return () => clearInterval(timer);
  }, [aberta, chave]);

  // Com chaves: o efeito não pode devolver o resultado de scrollIntoView (o React o chamaria como limpeza).
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [conversa.length]);

  return (
    <>
      <button type="button" className="botao botao--pequeno botao--avisar" onClick={abrir}>
        {conversa.length ? "Conversa com o responsável" : "Avisar um problema"}
      </button>
      <dialog ref={janela} className="janela" aria-labelledby="avisar-titulo" onClose={() => setAberta(false)}>
        <form onSubmit={enviar} className="janela__form">
          <h2 id="avisar-titulo">{conversa.length ? "Conversa com o responsável" : "Avisar um problema"}</h2>
          <p className="janela__nota">
            Não escreva nome, CPF, conta nem valor: o número do contrato basta. As mensagens vão para o Telegram do
            responsável e a resposta aparece aqui. Nada fica guardado no app: fechar ou recarregar a aba apaga a conversa.
          </p>
          {conversa.length > 0 && (
            <div className="chat" aria-live="polite">
              {conversa.map((m) => (
                <div key={`${m.minha}-${m.id}`} className={`chat__msg ${m.minha ? "chat__msg--minha" : ""}`}>
                  <span className="chat__quem">
                    {m.minha ? "Você" : "Responsável"} · {hora(m.quando)}
                  </span>
                  {m.texto}
                </div>
              ))}
              <p className="caso__meta">Aguardando resposta… pode fechar esta janela, a conversa continua enquanto a aba estiver aberta.</p>
              <div ref={fim} />
            </div>
          )}
          {!conversa.length && (
            <label className="campo campo--curto">
              Contrato (opcional)
              <input value={contrato} onChange={(e) => setContrato(e.target.value.replace(/[^0-9A-Za-z./-]/g, ""))} maxLength={20} inputMode="numeric" placeholder="Ex.: 14481" />
            </label>
          )}
          <label className="campo">
            {conversa.length ? "Mensagem" : "O que está errado"}
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={1000}
              rows={conversa.length ? 2 : 5}
              required
              placeholder={conversa.length ? "" : "Ex.: o 14481 deveria ser pago pelo Itaú"}
            />
          </label>
          {copia && (
            <p className="janela__nota">
              Vai junto uma cópia dos dados lidos do contrato {copia.contrato} ({copia.recibos.length} recibo(s),{" "}
              {copia.extratos.length} extrato(s)): lançamentos e valores, sem nome, CPF/CNPJ, conta nem endereço.
            </p>
          )}
          {estado.erro && (
            <p className="erro" role="alert">
              {estado.erro}
            </p>
          )}
          <div className="acoes janela__acoes">
            <button type="submit" className="botao" disabled={estado.enviando || !texto.trim()}>
              {estado.enviando ? "Enviando…" : "Enviar"}
            </button>
            <button type="button" className="botao botao--secundario" onClick={fechar}>
              Fechar
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
