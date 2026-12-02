import { useRef, useState } from "react";
import { enviarAlerta } from "../api";

/** "Avisar um problema": a pessoa descreve o que viu de errado e a mensagem vai para o Telegram do responsável. */
export function AvisarProblema() {
  const janela = useRef<HTMLDialogElement>(null);
  const [contrato, setContrato] = useState("");
  const [texto, setTexto] = useState("");
  const [estado, setEstado] = useState<{ enviando?: boolean; erro?: string; enviado?: boolean }>({});

  const abrir = () => {
    setEstado({});
    janela.current?.showModal();
  };
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setEstado({ enviando: true });
    try {
      await enviarAlerta({ tipo: "manual", contrato: contrato.trim(), texto });
      setContrato("");
      setTexto("");
      setEstado({ enviado: true });
    } catch (e) {
      setEstado({ erro: (e as Error).message });
    }
  };

  return (
    <>
      <button type="button" className="botao botao--texto" onClick={abrir}>
        Avisar um problema
      </button>
      <dialog ref={janela} className="janela" aria-labelledby="avisar-titulo">
        {estado.enviado ? (
          <>
            <h2 id="avisar-titulo">Aviso enviado</h2>
            <p>O responsável recebeu a mensagem. Obrigado!</p>
            <button type="button" className="botao" onClick={() => janela.current?.close()}>
              Fechar
            </button>
          </>
        ) : (
          <form onSubmit={enviar} className="janela__form">
            <h2 id="avisar-titulo">Avisar um problema</h2>
            <p className="caso__meta">
              Não escreva nome, CPF, conta nem valor: o número do contrato basta. A mensagem vai para o Telegram do
              responsável e não fica guardada no app.
            </p>
            <label className="campo">
              Contrato (opcional)
              <input value={contrato} onChange={(e) => setContrato(e.target.value.replace(/[^0-9A-Za-z./-]/g, ""))} maxLength={20} inputMode="numeric" placeholder="Ex.: 14481" />
            </label>
            <label className="campo">
              O que está errado
              <textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} rows={5} required placeholder="Ex.: o 14481 deveria ser pago pelo Itaú" />
            </label>
            {estado.erro && (
              <p className="erro" role="alert">
                {estado.erro}
              </p>
            )}
            <div className="acoes">
              <button type="submit" className="botao" disabled={estado.enviando || !texto.trim()}>
                {estado.enviando ? "Enviando…" : "Enviar"}
              </button>
              <button type="button" className="botao botao--secundario" onClick={() => janela.current?.close()}>
                Cancelar
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
