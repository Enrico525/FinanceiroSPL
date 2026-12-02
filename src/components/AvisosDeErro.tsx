import { O_QUE } from "../../shared/contrato";
import { useAvisos } from "../alerta";

/** Quadro em vermelho quando o app acha um possível bug (o mesmo que vai ao Telegram). Só na tela. */
export function AvisosDeErro() {
  const avisos = useAvisos();
  if (!avisos.length) return null;
  return (
    <section className="barrados aviso-topo nao-imprimir" role="alert">
      <h2>Possível erro no app</h2>
      <p>O app encontrou algo que pode ser um defeito dele mesmo, não do contrato. Confira antes de pagar.</p>
      <ul>
        {avisos.map((a, i) => (
          <li key={i}>
            <span>
              {O_QUE[a.categoria]}
              {a.contrato && (
                <>
                  {" · "}
                  <strong className="barrados__contrato">Contrato {a.contrato}</strong>
                </>
              )}
              {a.extrato && ` · extrato nº ${a.extrato}`}
              {a.detalhe && <span className="caso__meta"> · {a.detalhe}</span>}
            </span>
            <strong>
              {a.avisado === null ? "Avisando o responsável…" : a.avisado ? "Responsável avisado" : "Não deu para avisar: use “Avisar um problema”"}
            </strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
