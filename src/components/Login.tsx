import { useEffect, useRef, useState, type FormEvent } from "react";
import { entrar, ErroApi } from "../api";

// Captcha do login (Cloudflare Turnstile). A chave do site é pública; a secreta fica no Worker (TURNSTILE_SECRET).
// Local: chave de teste da Cloudflare, que sempre passa.
const CHAVE_SITE = ["localhost", "127.0.0.1"].includes(location.hostname) ? "1x00000000000000000000AA" : "0x4AAAAAAGeq9j5jhElfbNno";
type Turnstile = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void };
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
      const { usuario } = await entrar(String(dados.get("email")), String(dados.get("senha")), captcha);
      aoEntrar(usuario);
    } catch (err) {
      novoCaptcha();
      setErro(err instanceof ErroApi ? err.message : "Não foi possível entrar. Tente novamente.");
      setEnviando(false);
    }
  };

  return (
    <main className="login">
      <aside className="login__marca">
        <p className="login__marca-titulo">Recibos do Locatário × Extratos de Repasse</p>
        <p>Os PDFs exportados do NIDO são lidos e conferidos no seu computador.</p>
      </aside>
      <form className="login__cartao" onSubmit={enviar}>
        <img src="/marca/logo-login.png" alt="Special Imóveis" className="login__logo" />
        <h1>Conferência Financeira</h1>
        <p className="subtitulo">Acesso restrito a colaboradores autorizados.</p>

        <label className="campo">
          E-mail
          <input name="email" type="email" autoComplete="username" required maxLength={200} disabled={enviando} />
        </label>
        <label className="campo">
          Senha
          <input
            name="senha"
            type="password"
            autoComplete="current-password"
            required
            maxLength={200}
            disabled={enviando}
          />
        </label>

        <div ref={caixa} className="login__captcha" />

        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}

        <button type="submit" className="botao login__botao" disabled={enviando || !captcha}>
          {enviando ? "Entrando…" : captcha ? "Entrar" : "Aguardando verificação…"}
        </button>
        <p className="login__nota">Esqueceu a senha? Peça uma nova ao administrador.</p>
      </form>
    </main>
  );
}
