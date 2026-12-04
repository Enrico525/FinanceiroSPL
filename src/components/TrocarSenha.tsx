import { useEffect, useRef, useState, type FormEvent } from "react";
import { trocarMinhaSenha } from "../api";

/**
 * Pop-up obrigatório no primeiro acesso (ou depois que um administrador definiu a senha): fica na frente de tudo,
 * o resto da tela não responde e não dá para fechar sem trocar (ou sair).
 */
export function TrocarSenha({ aoTrocar, aoSair }: { aoTrocar: () => void; aoSair: () => void }) {
  const janela = useRef<HTMLDialogElement>(null);
  const [senha, setSenha] = useState("");
  const [repetir, setRepetir] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const d = janela.current;
    if (d && !d.open) d.showModal();
  }, []);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (senha !== repetir) return setErro("As duas senhas não são iguais.");
    setOcupado(true);
    setErro("");
    try {
      await trocarMinhaSenha(senha);
      janela.current?.close();
      aoTrocar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <dialog ref={janela} className="trocar-senha" aria-labelledby="trocar-senha-titulo" onCancel={(e) => e.preventDefault()}>
      <form onSubmit={enviar}>
        <h2 id="trocar-senha-titulo">Troque sua senha</h2>
        <p>Sua senha foi criada pelo administrador. Antes de continuar, escolha uma senha só sua (mínimo 8 caracteres).</p>
        <label className="campo">
          Nova senha
          <input type="password" required minLength={8} maxLength={72} value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" autoFocus />
        </label>
        <label className="campo">
          Repita a nova senha
          <input type="password" required minLength={8} maxLength={72} value={repetir} onChange={(e) => setRepetir(e.target.value)} autoComplete="new-password" />
        </label>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="trocar-senha__botoes">
          <button type="submit" className="botao" disabled={ocupado}>
            Trocar senha
          </button>
          <button type="button" className="botao botao--texto" onClick={aoSair}>
            Sair
          </button>
        </div>
      </form>
    </dialog>
  );
}
