// Bindings e variáveis do Worker (ver wrangler.jsonc e .env.example).
export interface Ambiente {
  AMBIENTE: string;
  /** Secret: chave aleatória (mín. 32 caracteres) que assina os cookies de sessão. Trocar = derrubar todas as sessões. */
  SESSION_SECRET: string;
  OPENAI_MODEL: string;
  /** Secret */
  OPENAI_API_KEY: string;
  /** Secret: https://<projeto>.supabase.co (login pelo Supabase Auth e tabelas em supabase/represados.sql). */
  SUPABASE_URL: string;
  /** Secret: chave secreta do Supabase (sb_secret_… ou service_role). Só o Worker usa. */
  SUPABASE_KEY: string;
  /** Secret: token do bot do Telegram (@BotFather) que manda os alertas (worker/alerta.ts). */
  TELEGRAM_TOKEN?: string;
  /** Secret: id do chat do Telegram que recebe os alertas. */
  TELEGRAM_CHAT_ID?: string;
  /** Secret: e-mail do administrador (área de usuárias e logs, worker/admin.ts). Sem ele, ninguém é administrador. */
  ADMIN_EMAIL?: string;
  /** Secret: chave secreta do widget Turnstile (captcha do login). Sem ela, ninguém entra. */
  TURNSTILE_SECRET?: string;
  /** "ligado" = login pede o código enviado ao e-mail (Supabase Auth com SMTP próprio). Outro valor ou ausente = só senha. */
  CODIGO_EMAIL?: string;
  DEV_EMAIL?: string;
  /** Arquivos do app (public/); o Worker entrega /dados/* só depois do login. */
  ASSETS: Fetcher;
  LIMITADOR: RateLimit;
  /** Salvamentos da conferência compartilhada (cada clique salva). */
  LIMITADOR_CONFERENCIA: RateLimit;
}
