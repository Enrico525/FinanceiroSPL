import { useEffect, useRef, type ReactNode } from "react";

/** Pop-up na frente da tela (fundo escurecido); fecha no "Fechar" ou no Esc. */
export function Janela({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: ReactNode }) {
  const janela = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = janela.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={janela} className="janela janela--larga" aria-label={titulo} onClose={aoFechar}>
      <div className="janela__topo">
        <h2>{titulo}</h2>
        <button type="button" className="botao botao--texto" onClick={() => janela.current?.close()}>
          Fechar
        </button>
      </div>
      {children}
    </dialog>
  );
}
