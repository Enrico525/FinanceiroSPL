import { useEffect, useRef, useState, type FormEvent } from "react";
import { confirmarCodigo, entrar, ErroApi } from "../api";

// Captcha do login (Cloudflare Turnstile). A chave do site é pública; a secreta fica no Worker (TURNSTILE_SECRET).
// Local: chave de teste da Cloudflare, que sempre passa.
const CHAVE_SITE = ["localhost", "127.0.0.1"].includes(location.hostname) ? "1x00000000000000000000AA" : "0x4AAAAAAGeq9j5jhElfbNno";
type Turnstile = {
  render: (el: HTMLElement, o: Record<string, unknown>) => string;
  reset: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

function carregarTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : falha());
    s.onerror = () => falha();
    document.head.appendChild(s);
  });
}

export function Login({ aoEntrar }: { aoEntrar: (usuario: string) => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState("");
  // Segundo passo: a senha passou e o código foi mandado para o e-mail.
  const [esperaCodigo, setEsperaCodigo] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useEffect(() => {
    let ativo = true;
    carregarTurnstile().then(
      (t) => {
        if (!ativo || !caixa.current || widget.current) return;
        widget.current = t.render(caixa.current, {
          sitekey: CHAVE_SITE,
          language: "pt-br",
          callback: (token: string) => setCaptcha(token),
          "expired-callback": () => setCaptcha(""),
          "error-callback": () => setCaptcha(""),
        });
      },
      () => ativo && setErro("Não foi possível carregar a verificação de segurança. Verifique a internet e recarregue a página."),
    );
    return () => {
      ativo = false;
    };
  }, []);

  /** O token do captcha vale uma vez só: depois de uma tentativa, pede outro. */
  const novoCaptcha = () => {
    setCaptcha("");
    if (widget.current) window.turnstile?.reset(widget.current);
  };

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const dados = new FormData(e.currentTarget);
    setEnviando(true);
    setErro(null);
    try {
      if (esperaCodigo) return aoEntrar((await confirmarCodigo(String(dados.get("codigo")), dados.get("confiar") === "sim")).usuario);
      const r = await entrar(String(dados.get("email")), String(dados.get("senha")), captcha);
      if ("usuario" in r) return aoEntrar(r.usuario);
      setEsperaCodigo(true);
      setEnviando(false);
    } catch (err) {
      if (!esperaCodigo) novoCaptcha();
      setErro(err instanceof ErroApi ? err.message : "Não foi possível entrar. Tente novamente.");
      setEnviando(false);
    }
  };

  return (
    <main className="login">
      <aside className="login__marca">
        <img src="/marca/logo-login.png" alt="Special Imóveis" className="login__logo" />
        <div>
          <p className="login__nome">Special Hub</p>
          <p className="login__descricao">Ferramentas internas da Special Imóveis.</p>
        </div>
        <img src="/marca/logo-login.png" alt="" className="login__simbolo" />
      </aside>
      <form className="login__cartao" onSubmit={enviar}>
        <h1>{esperaCodigo ? "Confira seu e-mail" : "Entrar"}</h1>
        <p className="subtitulo">
          {esperaCodigo
            ? "Mandamos um código para o seu e-mail. Ele vale por poucos minutos; se não chegar, veja o spam."
            : "Acesso restrito a colaboradores autorizados."}
        </p>

        {esperaCodigo ? (
          <>
            <label className="campo">
              Código do e-mail
              {/* key: campo novo, sem herdar o e-mail digitado antes; sem sugestões do navegador. */}
              <input
                key="codigo"
                name="codigo"
                inputMode="numeric"
                autoComplete="off"
                required
                pattern="[0-9 ]{6,12}"
                maxLength={12}
                disabled={enviando}
                autoFocus
              />
            </label>
            <label className="login__confiar">
              <input type="checkbox" name="confiar" value="sim" disabled={enviando} /> Confiar neste computador por 30 dias
              <span>Nos próximos logins aqui, só e-mail e senha. Não marque em computador de outra pessoa ou compartilhado.</span>
            </label>
          </>
        ) : (
          <>
            <label className="campo">
              E-mail
              <input name="email" type="email" autoComplete="username" required maxLength={200} disabled={enviando} />
            </label>
            <label className="campo">
              Senha
              <input name="senha" type="password" autoComplete="current-password" required maxLength={200} disabled={enviando} />
            </label>
          </>
        )}
        <div ref={caixa} className="login__captcha" hidden={esperaCodigo} />

        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}

        <button type="submit" className="botao login__botao" disabled={enviando || (!esperaCodigo && !captcha)}>
          {enviando ? "Entrando…" : esperaCodigo || captcha ? "Entrar" : "Aguardando verificação…"}
        </button>
        {esperaCodigo ? (
          <button
            type="button"
            className="botao botao--texto"
            onClick={() => {
              setEsperaCodigo(false);
              setErro(null);
              novoCaptcha();
            }}
          >
            Voltar e mandar outro código
          </button>
        ) : (
          <p className="login__nota">Esqueceu a senha? Peça uma nova ao administrador.</p>
        )}
      </form>
    </main>
  );
}
