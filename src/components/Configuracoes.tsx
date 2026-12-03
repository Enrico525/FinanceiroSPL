import { useEffect, useState } from "react";

type Tema = "auto" | "claro" | "escuro";
const OPCOES: { valor: Tema; nome: string }[] = [
  { valor: "auto", nome: "Automático (como o computador)" },
  { valor: "claro", nome: "Claro" },
  { valor: "escuro", nome: "Escuro" },
];

/** Botão redondo no topo com o tema claro/escuro (e, para o administrador, o acesso à área dele). A escolha vale só até recarregar: o app não guarda nada no navegador. */
export function Configuracoes({ aoAbrirAdmin }: { aoAbrirAdmin?: () => void }) {
  const [tema, setTema] = useState<Tema>("auto");
  useEffect(() => {
    const sistema = window.matchMedia("(prefers-color-scheme: dark)");
    const aplicar = () =>
      (document.documentElement.dataset.tema = tema === "auto" ? (sistema.matches ? "escuro" : "claro") : tema);
    aplicar();
    sistema.addEventListener("change", aplicar);
    return () => sistema.removeEventListener("change", aplicar);
  }, [tema]);

  return (
    <details className="config">
      <summary aria-label="Configurações" title="Configurações">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
      </summary>
      <div className="config__painel">
        <fieldset>
          <legend>Tema</legend>
          {OPCOES.map((o) => (
            <label key={o.valor}>
              <input type="radio" name="tema" checked={tema === o.valor} onChange={() => setTema(o.valor)} /> {o.nome}
            </label>
          ))}
        </fieldset>
        <p className="config__nota">A impressão sai sempre no tema claro.</p>
        {aoAbrirAdmin && (
          <button
            type="button"
            className="botao botao--secundario botao--pequeno config__admin"
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              aoAbrirAdmin();
            }}
          >
            Administrador
          </button>
        )}
      </div>
    </details>
  );
}
