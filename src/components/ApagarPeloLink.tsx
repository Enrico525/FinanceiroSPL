import { useEffect, useState } from "react";
import { apagarPeloLink, listarRepresados } from "../api";
import { Janela } from "./Janela";

/** Lê o que o link pede só para mostrar; quem confere a assinatura é o Worker ao apagar. */
function lerToken(token: string): { ids: number[]; contratos: string[]; por: string; exp: number; conferencia?: true } | null {
  try {
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
    return Array.isArray(p.ids) || p.conferencia === true ? p : null;
  } catch {
    return null;
  }
}

/** Pop-up aberto pelo link do Telegram ("Pedir para apagar"): o principal ou um master confirma e apaga. */
export function ApagarPeloLink({ token, pode, aoFechar }: { token: string; pode: boolean; aoFechar: () => void }) {
  const pedido = lerToken(token);
  const [nomes, setNomes] = useState<string[] | null>(null);
  const [achados, setAchados] = useState(0);
  const [estado, setEstado] = useState<"" | "apagando" | "feito">("");
  const [erro, setErro] = useState("");
  const vencido = !pedido || pedido.exp * 1000 < Date.now();

  useEffect(() => {
    if (!pode || vencido || pedido.conferencia) return;
    listarRepresados().then((r) => {
      const ids = new Set(pedido.ids);
      const meus = r.itens.filter((i) => ids.has(i.id));
      setAchados(meus.length);
      setNomes([...new Set(meus.flatMap((i) => (i.tipo === "repasse" ? [i.dados.proprietario] : [])))]);
    }, (e: Error) => setErro(e.message));
  }, []);

  const apagar = async () => {
    setEstado("apagando");
    setErro("");
    try {
      await apagarPeloLink(token);
      setEstado("feito");
    } catch (e) {
      setErro((e as Error).message);
      setEstado("");
    }
  };

  return (
    <Janela titulo={pedido?.conferencia ? "Pedido para apagar a conferência do dia" : "Pedido para apagar represados"} aoFechar={aoFechar}>
      {!pode ? (
        <p>Só o administrador principal ou um adm master pode apagar pelo link.</p>
      ) : vencido ? (
        <p>Este link não vale mais (venceu ou está incompleto). Apague pela página Administrador.</p>
      ) : estado === "feito" ? (
        <p role="status">Pronto: os documentos foram apagados do banco.</p>
      ) : pedido.conferencia ? (
        <>
          <p>
            Pedido por <strong>{pedido.por}</strong>: apagar a <strong>conferência do dia</strong> (Repasses juntados)? Não dá para desfazer.
          </p>
          <div className="acoes">
            <button type="button" className="botao" disabled={estado === "apagando"} onClick={apagar}>
              {estado === "apagando" ? "Apagando…" : "Apagar do banco"}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Pedido por <strong>{pedido.por}</strong> · contratos {pedido.contratos.join(", ") || "-"}.
          </p>
          {nomes === null ? (
            !erro && <p role="status">Carregando…</p>
          ) : achados === 0 ? (
            <p>Esses documentos já não estão no banco (já foram apagados).</p>
          ) : (
            <>
              <p>
                Apagar {achados} documento(s) guardado(s) de <strong>{nomes.join(", ") || "recibos sem extrato"}</strong>? Não dá para desfazer.
              </p>
              <div className="acoes">
                <button type="button" className="botao" disabled={estado === "apagando"} onClick={apagar}>
                  {estado === "apagando" ? "Apagando…" : "Apagar do banco"}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
    </Janela>
  );
}
