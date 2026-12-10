/** Ícone da Special enchendo de baixo para cima enquanto algo carrega; `pagina` = grande, no meio da tela. */
export function Carregando({ texto = "Carregando…", pagina = false }: { texto?: string; pagina?: boolean }) {
  return (
    <span className={pagina ? "carregador carregador--pagina" : "carregador"} role="status">
      <span className="carregador__icone" aria-hidden="true" />
      <span className="carregador__texto">{texto}</span>
    </span>
  );
}
