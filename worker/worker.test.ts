import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizarNome } from "../shared/credenciais";
import type { Ambiente } from "./ambiente";
import { autenticarComPapel } from "./auth";
import worker from "./index";
import { respostaArquivo } from "./resposta";
import { COOKIE_SESSAO, criarConfiavel, criarSessao } from "./sessao";
import { arquivoDa, montarMensagem, tipoDoArquivo } from "./alerta";

const autenticar = async (r: Request, env: Parameters<typeof autenticarComPapel>[1]) => (await autenticarComPapel(r, env))?.email ?? null;

const URL_APP = "https://financeiro.exemplo.com";
const SENHA = "senha-de-teste";
const ID = "0b7c2f4e-1111-4222-8333-944445555666";
const EMAIL = "maria@exemplo.com";

// Supabase falso: senha certa só para EMAIL; admin/users devolve `usuaria` (null = apagada); /rest/v1 devolve `rest`.
const chamadas: { url: string; init: RequestInit }[] = [];
const fetchOriginal = globalThis.fetch;
let usuaria: Record<string, unknown> | null = null;
// Outras contas do Supabase falso, por id (área do administrador).
let outras: Record<string, Record<string, unknown>> = {};
// Grupo de acesso da usuária de teste e as páginas que ele libera.
const GRUPO = "9a9a9a9a-1111-4222-8333-944445555666";
let paginasDoGrupo: string[] = [];
let rest = { status: 200, corpo: "[]" };
beforeEach(() => {
  chamadas.length = 0;
  usuaria = { id: ID, email: EMAIL, banned_until: null, app_metadata: { grupos: [GRUPO] } };
  paginasDoGrupo = ["juntar", "um", "geral", "represados"];
  outras = {};
  rest = { status: 200, corpo: "[]" };
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    if (url.includes("/rest/v1/grupos_acesso?select=paginas")) return Response.json(url.includes(GRUPO) ? [{ paginas: paginasDoGrupo }] : []);
    chamadas.push({ url, init });
    if (url.includes("challenges.cloudflare.com")) return Response.json({ success: JSON.parse(init.body as string).response === "ok" });
    if (url.includes("/auth/v1/token")) {
      const { email, password } = JSON.parse(init.body as string);
      return email === EMAIL && password === SENHA
        ? Response.json({ access_token: "x", user: { id: ID, email: EMAIL } })
        : Response.json({ error_code: "invalid_credentials" }, { status: 400 });
    }
    if (url.includes("/auth/v1/otp") || url.includes("/auth/v1/recover")) return Response.json({});
    if (url.includes("/auth/v1/verify")) {
      const { email, token } = JSON.parse(init.body as string);
      return email === EMAIL && token === "123456" ? Response.json({ user: { id: ID } }) : Response.json({ error_code: "otp_expired" }, { status: 403 });
    }
    if (url.includes("/auth/v1/admin/users/")) {
      if (init.method === "PUT" || init.method === "DELETE") return Response.json({});
      const id = decodeURIComponent(url.split("/admin/users/")[1]);
      const conta = id === ID ? usuaria : outras[id];
      return conta ? Response.json(conta) : new Response("{}", { status: 404 });
    }
    return new Response(rest.corpo, { status: rest.status });
  }) as typeof fetch;
});
afterEach(() => (globalThis.fetch = fetchOriginal));
const doBanco = () => chamadas.filter((c) => c.url.includes("/rest/v1/"));

async function ambiente(extra: Partial<Ambiente> = {}): Promise<Ambiente> {
  return {
    AMBIENTE: "producao",
    SESSION_SECRET: "s".repeat(40),
    SUPABASE_URL: "https://banco.exemplo.supabase.co",
    SUPABASE_KEY: "sb_secret_teste",
    TURNSTILE_SECRET: "turnstile_teste",
    ASSETS: { fetch: async () => new Response("{}") } as unknown as Fetcher,
    LIMITADOR: { limit: async () => ({ success: true }) } as unknown as RateLimit,
    LIMITADOR_CONFERENCIA: { limit: async () => ({ success: true }) } as unknown as RateLimit,
    ...extra,
  };
}

const comSessao = (token: string) => new Request(`${URL_APP}/api/eu`, { headers: { Cookie: `x=1; ${COOKIE_SESSAO}=${token}` } });

const login = (corpo: unknown, headers: Record<string, string> = {}) =>
  new Request(`${URL_APP}/auth/entrar`, {
    method: "POST",
    headers: {
      Origin: URL_APP,
      "X-Requested-With": "plataforma-financeira",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ captcha: "ok", ...(corpo as object) }),
  });

describe("normalizarNome", () => {
  it("tira acento, maiúscula e espaço extra", () => expect(normalizarNome("  María   SILVA ")).toBe("maria silva"));
});

describe("login", () => {
  it("entra com e-mail (sem diferença de maiúscula) e senha certos, conferidos no Supabase Auth", async () => {
    const r = await worker.fetch(login({ email: "  Maria@Exemplo.com ", senha: SENHA }), await ambiente());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ usuario: EMAIL });
    expect(r.headers.get("Set-Cookie")).toMatch(/^__Host-sessao=.+; HttpOnly; Secure; SameSite=Strict$/);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.parse(chamadas[0].init.body as string)).toMatchObject({ secret: "turnstile_teste", response: "ok" });
    expect(chamadas[1].url).toBe("https://banco.exemplo.supabase.co/auth/v1/token?grant_type=password");
    const headers = chamadas[1].init.headers as Record<string, string>;
    expect(headers.apikey).toBe("sb_secret_teste");
    expect(headers.Authorization).toBeUndefined();
  });

  it("recusa senha errada, e-mail inexistente e campos vazios com a mesma mensagem", async () => {
    const env = await ambiente();
    for (const corpo of [{ email: EMAIL, senha: "errada" }, { email: "fulano@exemplo.com", senha: SENHA }, {}]) {
      const r = await worker.fetch(login(corpo), env);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ erro: "credenciais_invalidas" });
      expect(r.headers.get("Set-Cookie")).toBeNull();
    }
  });

  it("Supabase fora do ar não cria sessão", async () => {
    globalThis.fetch = (async (url: string) =>
      url.includes("challenges.cloudflare.com") ? Response.json({ success: true }) : new Response("x", { status: 500 })) as typeof fetch;
    const r = await worker.fetch(login({ email: EMAIL, senha: SENHA }), await ambiente());
    expect(r.status).toBe(502);
    expect(r.headers.get("Set-Cookie")).toBeNull();
  });

  it("recusa login vindo de outro site, sem header do app ou por GET", async () => {
    const env = await ambiente();
    const certo = { email: EMAIL, senha: SENHA };
    expect((await worker.fetch(login(certo, { Origin: "https://malicioso.com" }), env)).status).toBe(400);
    expect((await worker.fetch(login(certo, { "X-Requested-With": "" }), env)).status).toBe(400);
    expect((await worker.fetch(new Request(`${URL_APP}/auth/entrar`), env)).status).toBe(400);
    expect(chamadas).toHaveLength(0);
  });

  it("recusa sem captcha, com captcha errado ou sem o Secret, antes de tentar a senha", async () => {
    for (const [corpo, extra] of [[{ captcha: "" }, {}], [{ captcha: "errado" }, {}], [{}, { TURNSTILE_SECRET: undefined }]] as const) {
      const r = await worker.fetch(login({ email: EMAIL, senha: SENHA, ...corpo }), await ambiente(extra));
      expect(r.status).toBe(403);
      expect(r.headers.get("Set-Cookie")).toBeNull();
    }
    expect(chamadas.some((c) => c.url.includes("/auth/v1/token"))).toBe(false);
  });

  describe("código por e-mail (CODIGO_EMAIL = ligado)", () => {
    const codigo = (corpo: unknown, cookie = "") =>
      new Request(`${URL_APP}/auth/codigo`, {
        method: "POST",
        headers: { Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(corpo),
      });
    const pendente = (r: Response) => r.headers.get("Set-Cookie")!.split(";")[0];

    it("senha certa manda o código e não cria sessão; código certo cria a sessão e apaga o pendente", async () => {
      const env = await ambiente({ CODIGO_EMAIL: "ligado" });
      const r = await worker.fetch(login({ email: EMAIL, senha: SENHA }), env);
      expect(await r.json()).toEqual({ codigo: true });
      expect(pendente(r)).toMatch(/^__Host-codigo=/);
      expect(JSON.parse(chamadas.find((c) => c.url.includes("/auth/v1/otp"))!.init.body as string)).toEqual({ email: EMAIL, create_user: false });

      const ok = await worker.fetch(codigo({ codigo: "123 456" }, pendente(r)), env);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ usuario: EMAIL });
      const cookies = ok.headers.getSetCookie();
      expect(cookies[0]).toMatch(/^__Host-sessao=.+; HttpOnly/);
      expect(cookies[1]).toMatch(/^__Host-codigo=; Path=\/; Max-Age=0/);
      // A sessão nova abre a API.
      expect((await worker.fetch(comSessao(cookies[0].split(";")[0].split("=")[1]), env)).status).toBe(200);
    });

    it("recusa código errado, sem o cookie pendente ou com o cookie de sessão no lugar", async () => {
      const env = await ambiente({ CODIGO_EMAIL: "ligado" });
      const c = pendente(await worker.fetch(login({ email: EMAIL, senha: SENHA }), env));
      expect((await worker.fetch(codigo({ codigo: "000000" }, c), env)).status).toBe(401);
      expect((await worker.fetch(codigo({ codigo: "123456" }), env)).status).toBe(401);
      const sessao = `__Host-codigo=${await criarSessao(ID, env)}`;
      expect((await worker.fetch(codigo({ codigo: "123456" }, sessao), env)).status).toBe(401);
    });

    it("confiar neste computador: o código certo devolve o cookie e o próximo login da mesma pessoa pula o código", async () => {
      const env = await ambiente({ CODIGO_EMAIL: "ligado" });
      const c = pendente(await worker.fetch(login({ email: EMAIL, senha: SENHA }), env));
      const semConfiar = await worker.fetch(codigo({ codigo: "123456" }, c), env);
      expect(semConfiar.headers.getSetCookie().some((k) => k.startsWith("__Host-confiavel="))).toBe(false);

      const ok = await worker.fetch(codigo({ codigo: "123456", confiar: true }, c), env);
      const confiavel = ok.headers.getSetCookie().find((k) => k.startsWith("__Host-confiavel="))!;
      expect(confiavel).toMatch(/Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);

      chamadas.length = 0;
      const r = await worker.fetch(login({ email: EMAIL, senha: SENHA }, { Cookie: confiavel.split(";")[0] }), env);
      expect(await r.json()).toEqual({ usuario: EMAIL });
      expect(chamadas.some((k) => k.url.includes("/auth/v1/otp"))).toBe(false);
    });

    it("cookie de confiança de outra pessoa (ou forjado) não pula o código", async () => {
      const env = await ambiente({ CODIGO_EMAIL: "ligado" });
      for (const cookie of [`__Host-confiavel=${await criarConfiavel("outra-pessoa", env)}`, `__Host-confiavel=${await criarSessao(ID, env)}`]) {
        const r = await worker.fetch(login({ email: EMAIL, senha: SENHA }, { Cookie: cookie }), env);
        expect(await r.json()).toEqual({ codigo: true });
      }
    });

    it("desligado, a senha certa entra direto (sem mandar e-mail)", async () => {
      const r = await worker.fetch(login({ email: EMAIL, senha: SENHA }), await ambiente());
      expect(await r.json()).toEqual({ usuario: EMAIL });
      expect(chamadas.some((c) => c.url.includes("/auth/v1/otp"))).toBe(false);
    });
  });

  it("bloqueia quando o limite de tentativas estoura", async () => {
    const env = await ambiente({ LIMITADOR: { limit: async () => ({ success: false }) } as unknown as RateLimit });
    expect((await worker.fetch(login({ email: EMAIL, senha: SENHA }), env)).status).toBe(429);
  });

  it("sair apaga o cookie", async () => {
    const r = await worker.fetch(
      new Request(`${URL_APP}/auth/sair`, { method: "POST", headers: { Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" }, body: "{}" }),
      await ambiente(),
    );
    expect(r.headers.get("Set-Cookie")).toMatch(/^__Host-sessao=; Path=\/; Max-Age=0;/);
  });
});

describe("autenticar", () => {
  it("aceita o usuário de desenvolvimento só em localhost e nunca em produção", async () => {
    const dev = await ambiente({ AMBIENTE: "desenvolvimento", DEV_EMAIL: "dev@exemplo.local" });
    expect(await autenticar(new Request("http://localhost:5173/api/eu"), dev)).toBe("dev@exemplo.local");
    expect(await autenticar(new Request(`${URL_APP}/api/eu`), dev)).toBeNull();
    expect(await autenticar(new Request("http://localhost/api/eu"), { ...dev, AMBIENTE: "producao" })).toBeNull();
  });

  it("aceita sessão válida e revoga na hora quem foi apagada ou bloqueada no Supabase", async () => {
    const env = await ambiente();
    const token = await criarSessao(ID, env);
    expect(await autenticar(comSessao(token), env)).toBe(EMAIL);
    expect(chamadas.at(-1)!.url).toBe(`https://banco.exemplo.supabase.co/auth/v1/admin/users/${ID}`);
    usuaria = { id: ID, email: EMAIL, banned_until: "2999-01-01T00:00:00Z" };
    expect(await autenticar(comSessao(token), env)).toBeNull();
    usuaria = { id: ID, email: EMAIL, banned_until: "2000-01-01T00:00:00Z" };
    expect(await autenticar(comSessao(token), env)).toBe(EMAIL);
    usuaria = null;
    expect(await autenticar(comSessao(token), env)).toBeNull();
    globalThis.fetch = (async () => {
      throw new Error("rede");
    }) as typeof fetch;
    expect(await autenticar(comSessao(token), env)).toBeNull();
  });

  it("recusa sem cookie, cookie adulterado, outra chave, expirado ou SESSION_SECRET curto", async () => {
    const env = await ambiente();
    const token = await criarSessao(ID, env);
    expect(await autenticar(new Request(`${URL_APP}/api/eu`), env)).toBeNull();
    expect(await autenticar(comSessao(token.slice(0, -2) + "xx"), env)).toBeNull();
    expect(await autenticar(comSessao(token), { ...env, SESSION_SECRET: "t".repeat(40) })).toBeNull();
    expect(await autenticar(comSessao(await criarSessao(ID, env, -10)), env)).toBeNull();
    expect(await autenticar(comSessao(token), { ...env, SESSION_SECRET: "curto" })).toBeNull();
    expect(chamadas).toHaveLength(0);
  });

  it("API exige sessão: /api/eu sem login dá 401", async () => {
    const r = await worker.fetch(new Request(`${URL_APP}/api/eu`), await ambiente());
    expect(r.status).toBe(401);
  });
});

describe("represados (Supabase)", () => {
  const recibo = { arquivo: "r.pdf", pagina: 1, contrato: "1", locatario: "Fulano", locador: "Beltrano", endereco: "Rua A", vencimento: "10/11/2026", linhas: [], pago: 100 };
  const pedir = async (caminho: string, corpo?: unknown, extra: Partial<Ambiente> = {}) => {
    const env = await ambiente(extra);
    const token = await criarSessao(ID, env);
    const headers: Record<string, string> = { Cookie: `${COOKIE_SESSAO}=${token}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    return worker.fetch(new Request(`${URL_APP}${caminho}`, corpo === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(corpo) }), env);
  };
  const falsoSupabase = (status = 200) => {
    rest = { status, corpo: status === 200 ? "[]" : "x" };
    chamadas.length = 0;
  };

  it("guarda com o usuário e a chave só no apikey", async () => {
    falsoSupabase();
    const r = await pedir("/api/represados", { recibos: [recibo], repasses: [] });
    expect(r.status).toBe(200);
    expect(doBanco()[0].url).toBe("https://banco.exemplo.supabase.co/rest/v1/represados");
    expect(JSON.parse(doBanco()[0].init.body as string)).toEqual([{ tipo: "recibo", dados: recibo, guardado_por: EMAIL }]);
    expect((doBanco()[0].init.headers as Record<string, string>).apikey).toBe("sb_secret_teste");
  });

  it("conta o limite do corpo em bytes: acento ocupa dois", async () => {
    falsoSupabase();
    // ~2,1 milhões de caracteres, mas ~4,2 MB: passa do limite de 4 MB.
    const r = await pedir("/api/represados", { recibos: [{ ...recibo, locador: "é".repeat(2_100_000) }], repasses: [] });
    expect(await r.json()).toEqual({ erro: "texto_muito_extenso" });
    expect(doBanco()).toHaveLength(0);
  });

  it("recusa dados fora do formato e lote vazio, sem chamar o banco", async () => {
    falsoSupabase();
    expect((await pedir("/api/represados", { recibos: [{ ...recibo, extra: 1 }], repasses: [] })).status).toBe(400);
    expect((await pedir("/api/represados", { recibos: [], repasses: [] })).status).toBe(400);
    expect((await pedir("/api/represados/apagar", { ids: ["1); drop"] }, { ADMIN_EMAIL: EMAIL })).status).toBe(400);
    expect(doBanco()).toHaveLength(0);
  });

  it("apaga só os ids pedidos, guardando antes a cópia da caixa (com o recibo do mesmo contrato que fica), e lista", async () => {
    falsoSupabase();
    // Quem não é administrador não apaga direto (pede pelo "Pedir para apagar").
    expect((await pedir("/api/represados/apagar", { ids: [3, 7] })).status).toBe(403);
    expect(doBanco()).toHaveLength(0);
    const linha = (id: number, tipo: string, contrato: string) => ({ id, tipo, dados: { contrato, n: id } });
    rest.corpo = JSON.stringify([linha(3, "repasse", "10"), linha(7, "recibo", "10"), linha(9, "recibo", "10"), linha(11, "recibo", "20"), linha(12, "repasse", "20")]);
    expect((await pedir("/api/represados/apagar", { ids: [3, 7] }, { ADMIN_EMAIL: EMAIL })).status).toBe(200);
    expect(doBanco().map((c) => [c.init.method ?? "GET", c.url.split("/rest/v1/")[1]])).toEqual([
      ["GET", "represados?select=id,tipo,dados"],
      ["POST", "represados_concluidos"],
      ["DELETE", "represados?id=in.(3,7)&select=id"],
    ]);
    expect(JSON.parse(doBanco()[1].init.body as string)).toEqual({
      base: { recibos: [linha(7, "recibo", "10").dados, linha(9, "recibo", "10").dados], repasses: [linha(3, "repasse", "10").dados], anteriores: [] },
      concluida_por: EMAIL,
    });
    expect((doBanco()[2].init.headers as Record<string, string>)["X-Usuario"]).toBe(EMAIL);
    // Cópia falhou: nada é apagado.
    chamadas.length = 0;
    const fetchAntes = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) =>
      url.includes("represados_concluidos") ? new Response("x", { status: 500 }) : fetchAntes(url, init)) as typeof fetch;
    expect((await pedir("/api/represados/apagar", { ids: [3, 7] }, { ADMIN_EMAIL: EMAIL })).status).toBe(502);
    globalThis.fetch = fetchAntes;
    expect(doBanco().some((c) => c.init.method === "DELETE")).toBe(false);
    rest.corpo = "[]";
    expect(await (await pedir("/api/represados")).json()).toEqual({ itens: [], nomes: [], grupos: {}, somaCaucao: [], semAvisoBanco: [] });
    expect(doBanco().map((c) => c.url).slice(1)).toEqual([
      "https://banco.exemplo.supabase.co/rest/v1/represados?select=id,tipo,dados&order=id",
      "https://banco.exemplo.supabase.co/rest/v1/represados_nomes?select=nome,grupo,soma_caucao,sem_aviso_banco",
    ]);
  });

  it("falha do banco vira falha_banco; sem login não chega ao banco", async () => {
    falsoSupabase(500);
    expect(await (await pedir("/api/represados")).json()).toEqual({ erro: "falha_banco" });
    chamadas.length = 0;
    const r = await worker.fetch(new Request(`${URL_APP}/api/represados`), await ambiente());
    expect(r.status).toBe(401);
    expect(doBanco()).toHaveLength(0);
  });
});

describe("calendário de contas (Supabase)", () => {
  const CONTA = "1c1c1c1c-1111-4222-8333-944445555666";
  const nova = { nome: "Conta de luz", valor: 12345, vencimento: "2026-12-10", mensal: true };
  const pedir = async (caminho: string, corpo?: unknown) => {
    const env = await ambiente();
    const token = await criarSessao(ID, env);
    const headers: Record<string, string> = { Cookie: `${COOKIE_SESSAO}=${token}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    chamadas.length = 0;
    return worker.fetch(new Request(`${URL_APP}${caminho}`, corpo === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(corpo) }), env);
  };

  it("sem a página liberada, recusa sem chamar o banco", async () => {
    expect(await (await pedir("/api/contas")).json()).toEqual({ erro: "sem_permissao" });
    expect(doBanco()).toHaveLength(0);
  });

  it("lista, cria, muda e apaga com a página liberada", async () => {
    paginasDoGrupo = ["calendario"];
    expect((await pedir("/api/contas")).status).toBe(200);
    expect(doBanco()[0].url).toBe("https://banco.exemplo.supabase.co/rest/v1/contas?select=id,nome,descricao,cor,valor,vencimento,mensal,parcelas,meses&order=vencimento,nome");

    expect((await pedir("/api/contas", { contas: [nova] })).status).toBe(200);
    expect(JSON.parse(doBanco()[0].init.body as string)).toEqual([{ ...nova, descricao: "", cor: "", parcelas: 0 }]);

    const meses = { "2026-12": { valor: 15000, paga: true } };
    expect((await pedir("/api/contas/mudar", { ...nova, id: CONTA, meses })).status).toBe(200);
    expect(doBanco()[0]).toMatchObject({ url: expect.stringContaining(`contas?id=eq.${CONTA}`), init: { method: "PATCH" } });
    expect(JSON.parse(doBanco()[0].init.body as string)).toEqual({ ...nova, descricao: "", cor: "", parcelas: 0, meses });

    expect((await pedir("/api/contas/apagar", { id: CONTA })).status).toBe(200);
    expect(doBanco()[0]).toMatchObject({ url: expect.stringContaining(`contas?id=eq.${CONTA}`), init: { method: "DELETE" } });
  });

  it("recusa data impossível, valor negativo, campo a mais e id fora do formato", async () => {
    paginasDoGrupo = ["calendario"];
    expect((await pedir("/api/contas", { contas: [{ ...nova, vencimento: "2026-02-30" }] })).status).toBe(400);
    expect((await pedir("/api/contas", { contas: [{ ...nova, valor: -1 }] })).status).toBe(400);
    expect((await pedir("/api/contas", { contas: [{ ...nova, extra: 1 }] })).status).toBe(400);
    expect((await pedir("/api/contas", { contas: [{ ...nova, descricao: "x".repeat(501) }] })).status).toBe(400);
    expect((await pedir("/api/contas", { contas: [{ ...nova, cor: "red;background:url(x)" }] })).status).toBe(400);
    expect((await pedir("/api/contas/mudar", { ...nova, id: "1); drop", meses: {} })).status).toBe(400);
    expect((await pedir("/api/contas/mudar", { ...nova, id: CONTA, meses: { "2026-13": { paga: true } } })).status).toBe(400);
    expect((await pedir("/api/contas/mudar", { ...nova, id: CONTA, meses: { "2026-12": { dia: 32 } } })).status).toBe(400);
    expect(doBanco()).toHaveLength(0);
  });
});

describe("chat com a administração (Supabase)", () => {
  const OUTRA = "2d2d2d2d-1111-4222-8333-944445555666";
  const pedir = async (caminho: string, corpo?: unknown, extra: Partial<Ambiente> = {}) => {
    const env = await ambiente(extra);
    const headers: Record<string, string> = { Cookie: `${COOKIE_SESSAO}=${await criarSessao(ID, env)}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    chamadas.length = 0;
    return worker.fetch(new Request(`${URL_APP}${caminho}`, corpo === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(corpo) }), env);
  };
  const ADMIN = { ADMIN_EMAIL: EMAIL };

  it("conta comum só alcança a própria conversa, sem escolher pessoa nem forjar o autor", async () => {
    expect((await pedir("/api/chat")).status).toBe(403);
    expect((await pedir("/api/chat/abrir", { pessoa: OUTRA })).status).toBe(400);
    expect((await pedir("/api/chat", { pessoa: OUTRA, texto: "oi" })).status).toBe(400);
    expect((await pedir("/api/chat", { texto: "oi", de_admin: true })).status).toBe(400);
    expect((await pedir("/api/chat", { texto: "  " })).status).toBe(400);
    expect((await pedir("/api/chat", { texto: "x".repeat(1201) })).status).toBe(400);
    expect(doBanco()).toHaveLength(0);

    expect((await pedir("/api/chat", { texto: " oi " })).status).toBe(200);
    expect(JSON.parse(doBanco()[0].init.body as string)).toEqual({ pessoa: ID, autor: EMAIL, de_admin: false, texto: "oi" });
  });

  it("abrir devolve em ordem e marca como lidas só as do outro lado, até a última devolvida", async () => {
    const m = (id: number, de_admin: boolean, lida: boolean) => ({ id, autor: "a@b.c", de_admin, texto: "t", lida, criada_em: "2026-12-29T12:00:00Z" });
    rest.corpo = JSON.stringify([m(9, true, false), m(8, false, false)]);
    const lidas = (await (await pedir("/api/chat/abrir", {})).json()) as { id: number }[];
    expect(lidas.map((x) => x.id)).toEqual([8, 9]);
    expect(doBanco()[0].url).toContain(`pessoa=eq.${ID}`);
    expect(doBanco()[1]).toMatchObject({ url: expect.stringContaining(`chat?pessoa=eq.${ID}&de_admin=is.true&lida=is.false&id=lte.9`), init: { method: "PATCH" } });
    // Só as próprias por ler: nada a marcar.
    rest.corpo = JSON.stringify([m(8, false, false)]);
    await pedir("/api/chat/abrir", {});
    expect(doBanco()).toHaveLength(1);
  });

  it("administrador responde a quem existe; sem pessoa (ou na dele), escreve na própria conversa", async () => {
    outras[OUTRA] = { id: OUTRA, email: "ana@exemplo.com", app_metadata: {} };
    expect((await pedir("/api/chat", { pessoa: OUTRA, texto: "oi" }, ADMIN)).status).toBe(200);
    expect(JSON.parse(doBanco()[0].init.body as string)).toMatchObject({ pessoa: OUTRA, autor: EMAIL, de_admin: true });
    for (const corpo of [{ texto: "oi" }, { pessoa: ID, texto: "oi" }]) {
      expect((await pedir("/api/chat", corpo, ADMIN)).status).toBe(200);
      expect(JSON.parse(doBanco()[0].init.body as string)).toMatchObject({ pessoa: ID, de_admin: false });
    }
    delete outras[OUTRA];
    expect((await pedir("/api/chat", { pessoa: OUTRA, texto: "oi" }, ADMIN)).status).toBe(400);
    expect(doBanco()).toHaveLength(0);
  });

  it("lista as conversas com as não lidas de cada pessoa", async () => {
    rest.corpo = JSON.stringify([
      { pessoa: OUTRA, de_admin: false, lida: false },
      { pessoa: ID, de_admin: true, lida: false },
      { pessoa: OUTRA, de_admin: false, lida: true },
    ]);
    expect(await (await pedir("/api/chat", undefined, ADMIN)).json()).toEqual([{ pessoa: OUTRA, novas: 1 }, { pessoa: ID, novas: 1 }]); // na própria, contam as respostas
  });

  it("/api/eu traz as não lidas, e continua respondendo se o chat falhar", async () => {
    rest.corpo = '[{"id":1},{"id":2}]';
    expect(await (await pedir("/api/eu")).json()).toMatchObject({ chatNovas: 2 });
    expect(doBanco()[0].url).toContain(`de_admin=is.true&pessoa=eq.${ID}`);
    rest = { status: 500, corpo: "{}" };
    const r = await pedir("/api/eu");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ chatNovas: 0 });
  });

  it("Telegram: a mensagem vai com o id guardado; a resposta entra uma vez na conversa certa", async () => {
    const TG = { TELEGRAM_TOKEN: "123:abc", TELEGRAM_CHAT_ID: "42", ADMIN_EMAIL: "chefe@exemplo.com" };
    const antes = globalThis.fetch;
    let pendentes: unknown[] = [];
    let linhas = [{ id: 5, pessoa: OUTRA, telegram_id: 70 }];
    let telegramNoAr = true;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      if (url.includes("api.telegram.org")) {
        chamadas.push({ url, init });
        if (!telegramNoAr) throw new Error("fora do ar");
        return url.includes("/getUpdates") ? Response.json({ result: pendentes }) : Response.json({ result: { message_id: 70 } });
      }
      if (url.includes("chat?select=id,pessoa,telegram_id")) return Response.json(linhas);
      return antes(url, init);
    }) as typeof fetch;
    try {
      rest.corpo = '[{"id":5}]';
      expect((await pedir("/api/chat", { texto: "oi" }, TG)).status).toBe(200);
      const enviada = JSON.parse(chamadas.find((c) => c.url.endsWith("/sendMessage"))!.init.body as string);
      expect(enviada.text).toContain(EMAIL);
      expect(doBanco().at(-1)).toMatchObject({ url: expect.stringContaining("chat?id=eq.5"), init: { method: "PATCH", body: '{"telegram_id":70}' } });
      // Telegram fora do ar: a mensagem fica no app do mesmo jeito.
      telegramNoAr = false;
      expect((await pedir("/api/chat", { texto: "oi" }, TG)).status).toBe(200);
      expect((await pedir("/api/eu", undefined, TG)).status).toBe(200);
      telegramNoAr = true;

      const msg = (id: number, responde: number, texto = "resposta", chat = 42) => ({ message: { message_id: id, date: 1, chat: { id: chat }, text: texto, reply_to_message: { message_id: responde } } });
      pendentes = [msg(71, 70), msg(72, 999), msg(73, 70, "de outro chat", 99), msg(74, 70, "/apagar")];
      const cron = async () => {
        chamadas.length = 0;
        await worker.scheduled({ cron: "*/30 * * * *" } as ScheduledController, await ambiente(TG));
        return doBanco().map((c) => [c.init.method, c.url.split("/rest/v1/")[1], JSON.parse(c.init.body as string)]);
      };
      expect(await cron()).toEqual([
        ["POST", "chat?on_conflict=telegram_id", { pessoa: OUTRA, autor: "chefe@exemplo.com", de_admin: true, texto: "resposta", arquivo_id: null, arquivo_tipo: null, criada_em: "1970-01-01T00:00:01.000Z", telegram_id: 71 }],
        ["PATCH", `chat?pessoa=eq.${OUTRA}&de_admin=is.false&lida=is.false&id=lte.5`, { lida: true }],
      ]);
      // A mesma resposta continua pendente no Telegram: não entra de novo.
      linhas = [...linhas, { id: 6, pessoa: OUTRA, telegram_id: 71 }];
      expect(await cron()).toEqual([]);
      // Ninguém conversou: nem consulta o Telegram.
      linhas = [];
      await pedir("/api/chat/abrir", {}, TG);
      expect(chamadas.some((c) => c.url.includes("getUpdates"))).toBe(false);
    } finally {
      globalThis.fetch = antes;
    }
  });

  it("arquivos: tipo pelo conteúdo, enviado ao Telegram, e só quem é da conversa abre", async () => {
    const TG = { TELEGRAM_TOKEN: "123:abc", TELEGRAM_CHAT_ID: "42" };
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
    const antes = globalThis.fetch;
    let foto = true;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      if (!url.includes("api.telegram.org")) return antes(url, init);
      chamadas.push({ url, init });
      if (url.includes("/getFile")) return Response.json({ result: { file_path: "photos/1.png" } });
      if (url.includes("/file/bot")) return new Response(png);
      if (url.endsWith("/sendPhoto")) return foto ? Response.json({ result: { message_id: 80, photo: [{ file_id: "p" }, { file_id: "g" }] } }) : new Response("{}", { status: 400 });
      return Response.json({ result: { message_id: 81, document: { file_id: "d" } } });
    }) as typeof fetch;
    const enviar = async (corpo: Uint8Array<ArrayBuffer>, busca = "", extra: Partial<Ambiente> = TG, headers: Record<string, string> = {}) => {
      const env = await ambiente(extra);
      const h = { Cookie: `${COOKIE_SESSAO}=${await criarSessao(ID, env)}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/octet-stream", ...headers };
      chamadas.length = 0;
      return worker.fetch(new Request(`${URL_APP}/api/chat/arquivo${busca}`, { method: "POST", headers: h, body: corpo }), env);
    };
    try {
      expect((await enviar(png)).status).toBe(200);
      expect(JSON.parse(doBanco()[0].init.body as string)).toEqual({ pessoa: ID, autor: EMAIL, de_admin: false, texto: "", telegram_id: 80, arquivo_id: "g", arquivo_tipo: "imagem" });
      // Foto que o Telegram recusa (proporção) vai como documento.
      foto = false;
      expect((await enviar(png)).status).toBe(200);
      expect(JSON.parse(doBanco()[0].init.body as string)).toMatchObject({ telegram_id: 81, arquivo_id: "d" });

      // Recusados sem sair do Worker: outro tipo, grande demais, conversa de outra pessoa, fora do app.
      const texto = new TextEncoder().encode("<svg onload=alert(1)>");
      const grande = new Uint8Array(10 * 1024 * 1024 + 1);
      grande.set(png);
      expect((await enviar(new Uint8Array(texto))).status).toBe(415);
      expect((await enviar(grande)).status).toBe(415);
      expect((await enviar(png, `?pessoa=${OUTRA}`)).status).toBe(400);
      expect((await enviar(png, "", TG, { Origin: "https://outro.com" })).status).toBe(400);
      expect(chamadas.some((c) => c.url.includes("telegram"))).toBe(false);

      rest.corpo = '[{"arquivo_id":"g"}]';
      const r = await pedir("/api/chat/arquivo?id=5", undefined, TG);
      expect([r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control")]).toEqual([200, "image/png", "no-store"]);
      expect(new Uint8Array(await r.arrayBuffer())).toEqual(png);
      expect(doBanco()[0].url).toContain(`id=eq.5&arquivo_id=not.is.null&pessoa=eq.${ID}`); // conta comum: só a própria conversa
      await pedir("/api/chat/arquivo?id=5", undefined, { ...TG, ...ADMIN });
      expect(doBanco()[0].url).not.toContain("pessoa=");
      rest.corpo = "[]";
      expect((await pedir("/api/chat/arquivo?id=5", undefined, TG)).status).toBe(404);
      expect((await pedir("/api/chat/arquivo?id=5;x", undefined, TG)).status).toBe(404);
    } finally {
      globalThis.fetch = antes;
    }
  });

  it("reconhece foto e áudio do Telegram e o tipo pelo começo do arquivo", () => {
    expect(arquivoDa({ message_id: 1, photo: [{ file_id: "p" }, { file_id: "g" }] })).toEqual({ id: "g", tipo: "imagem" });
    expect(arquivoDa({ message_id: 1, voice: { file_id: "v" } })).toEqual({ id: "v", tipo: "audio" });
    expect(arquivoDa({ message_id: 1, document: { file_id: "d", mime_type: "application/pdf" } })).toBeNull();
    const tipo = (s: string) => tipoDoArquivo(new Uint8Array([...s].map((c) => c.charCodeAt(0))))?.mime;
    expect(["OggS....", "\x1aE\xdf\xa3", "\0\0\0\x20ftypM4A ", "\0\0\0\x20ftypheic", "ID3", "\xff\xfb", "\xff\xd8\xff", "%PDF-", ""].map(tipo)).toEqual(["audio/ogg", "audio/webm", "audio/mp4", undefined, "audio/mpeg", "audio/mpeg", "image/jpeg", undefined, undefined]);
  });

  it("áudio em partes (Range)", async () => {
    const pedido = (faixa?: string) => respostaArquivo(new Request(URL_APP, faixa ? { headers: { Range: faixa } } : {}), new Uint8Array([1, 2, 3, 4]), "audio/ogg");
    expect(pedido().status).toBe(200);
    const r = pedido("bytes=1-2");
    expect([r.status, r.headers.get("Content-Range"), [...new Uint8Array(await r.arrayBuffer())]]).toEqual([206, "bytes 1-2/4", [2, 3]]);
    expect(pedido("bytes=0-").headers.get("Content-Range")).toBe("bytes 0-3/4");
  });

  it("cron da meia-noite apaga só as mensagens com mais de 7 dias", async () => {
    await worker.scheduled({ cron: "0 3 * * *" } as ScheduledController, await ambiente());
    const c = doBanco().find((x) => x.url.includes("/chat?"))!;
    expect(c.init.method).toBe("DELETE");
    expect(Math.abs(Date.now() - 7 * 864e5 - Date.parse(c.url.split("criada_em=lt.")[1]))).toBeLessThan(60_000);
  });
});

describe("base da conferência de áreas (/dados)", () => {
  const pedir = async (cookie = true) => {
    const env = await ambiente({ ASSETS: { fetch: async () => new Response("{}", { headers: { "Cache-Control": "public, max-age=0" } }) } as unknown as Fetcher });
    const headers: Record<string, string> = cookie ? { Cookie: `${COOKIE_SESSAO}=${await criarSessao(ID, env)}` } : {};
    return worker.fetch(new Request(`${URL_APP}/dados/terrenos.json`, { headers }), env);
  };

  it("sem login dá 401 e sem a página dá 403", async () => {
    expect((await pedir(false)).status).toBe(401);
    expect((await pedir()).status).toBe(403);
  });

  it("com a página liberada entrega o arquivo sem cache compartilhado", async () => {
    paginasDoGrupo = ["areas"];
    const r = await pedir();
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("private, no-cache");
  });
});

describe("conferência compartilhada (Supabase)", () => {
  const pedir = async (caminho: string, corpo?: unknown) => {
    const env = await ambiente();
    const token = await criarSessao(ID, env);
    const headers: Record<string, string> = { Cookie: `${COOKIE_SESSAO}=${token}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    const r = await worker.fetch(new Request(`${URL_APP}${caminho}`, corpo === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(corpo) }), env);
    return { status: r.status, corpo: await r.json() };
  };
  const base = { recibos: [], repasses: [], anteriores: [] };
  const decisoes = { removidos: [], liberados: [], separados: [], aceitos: ["1|10/11/2026|a.pdf"], escolhas: { "1|X": "ITAÚ" }, manuais: [] };
  const banco = (status: number, corpo: string) => {
    rest = { status, corpo };
    chamadas.length = 0;
  };
  const corpoDe = (i: number) => JSON.parse(doBanco()[i].init.body as string);

  it("cria a conferência na versão 1 e grava o log com quem fez", async () => {
    banco(201, "");
    const r = await pedir("/api/conferencia", { versao: null, base, decisoes, acoes: [{ acao: "conferiu", contrato: "", extrato: "" }] });
    expect(r).toEqual({ status: 200, corpo: { versao: 1 } });
    expect(doBanco()[0].url).toBe("https://banco.exemplo.supabase.co/rest/v1/conferencia");
    expect(corpoDe(0)).toMatchObject({ id: 1, versao: 1, base, decisoes, atualizado_por: EMAIL });
    expect(doBanco()[1].url).toBe("https://banco.exemplo.supabase.co/rest/v1/conferencia_log");
    expect(corpoDe(1)).toEqual([{ acao: "conferiu", contrato: "", extrato: "", feito_por: EMAIL }]);
  });

  it("salva só se o banco ainda está na versão da tela; sem base, o banco mantém a dele", async () => {
    banco(200, '[{"versao":4}]');
    const r = await pedir("/api/conferencia", { versao: 3, decisoes, acoes: [] });
    expect(r).toEqual({ status: 200, corpo: { versao: 4 } });
    expect(doBanco()[0].url).toBe("https://banco.exemplo.supabase.co/rest/v1/conferencia?id=eq.1&versao=eq.3&select=versao");
    expect(doBanco()[0].init.method).toBe("PATCH");
    expect(corpoDe(0)).not.toHaveProperty("base");
    expect(doBanco()).toHaveLength(1); // sem ações, sem log
  });

  it("a outra pessoa salvou antes: conferencia_mudou e log de conflito", async () => {
    banco(200, "[]");
    const r = await pedir("/api/conferencia", { versao: 3, decisoes, acoes: [{ acao: "excluiu", contrato: "14793", extrato: "5521" }] });
    expect(r).toEqual({ status: 409, corpo: { erro: "conferencia_mudou" } });
    expect(corpoDe(1)).toEqual([{ acao: "conflito", contrato: "", extrato: "", feito_por: EMAIL }]);
    banco(409, "");
    expect((await pedir("/api/conferencia", { versao: null, base, decisoes, acoes: [] })).corpo).toEqual({ erro: "conferencia_mudou" });
  });

  it("log só aceita números: texto (nome) no contrato é recusado sem chamar o banco", async () => {
    banco(200, "[]");
    const r = await pedir("/api/conferencia", { versao: 3, decisoes, acoes: [{ acao: "excluiu", contrato: "14793 Maria", extrato: "" }] });
    expect(r.status).toBe(400);
    expect((await pedir("/api/conferencia", { versao: 3, decisoes: { ...decisoes, escolhas: { x: "SANTANDER" } }, acoes: [] })).status).toBe(400);
    expect(doBanco()).toHaveLength(0);
  });

  it("busca leve: mesma versão não baixa os dados", async () => {
    banco(200, '[{"versao":2}]');
    expect((await pedir("/api/conferencia?versao=2")).corpo).toEqual({ mesma: true });
    expect(doBanco().map((c) => c.url)).toEqual(["https://banco.exemplo.supabase.co/rest/v1/conferencia?select=versao&id=eq.1"]);
    banco(200, "[]");
    expect((await pedir("/api/conferencia")).corpo).toEqual({ conferencia: null });
    expect((await pedir("/api/conferencia?versao=1)")).status).toBe(400);
  });

  it("não há mais rota para concluir a conferência (só o cron apaga)", async () => {
    expect((await pedir("/api/conferencia/apagar", {})).status).toBe(404);
    expect(doBanco()).toEqual([]);
  });

  it("concluir: copia para as concluídas e só então tira a da tela; versão velha ou mudança no meio recusa sem perder", async () => {
    const linha = JSON.stringify([{ versao: 3, base, decisoes }]);
    let saiu = '[{"id":1}]';
    const fetchAntes = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      if (!url.includes("/rest/v1/conferencia")) return fetchAntes(url, init);
      chamadas.push({ url, init });
      if (url.includes("conferencia?select=")) return new Response(linha);
      if (url.includes("conferencias_concluidas?select=id")) return new Response('[{"id":9}]');
      if (url.includes("conferencia?id=eq.1&versao=")) return new Response(saiu);
      return new Response("[]");
    }) as typeof fetch;
    try {
      chamadas.length = 0;
      expect((await pedir("/api/conferencia/concluir", { versao: 2 })).corpo).toEqual({ erro: "conferencia_mudou" });
      expect(doBanco().map((c) => c.init.method ?? "GET")).toEqual(["GET"]);

      chamadas.length = 0;
      expect((await pedir("/api/conferencia/concluir", { versao: 3 })).status).toBe(200);
      const passos = doBanco().map((c) => [c.init.method ?? "GET", c.url.split("/rest/v1/")[1]]);
      expect(passos).toEqual([
        ["GET", "conferencia?select=versao,base,decisoes&id=eq.1"],
        ["POST", "conferencias_concluidas?select=id"],
        ["DELETE", "conferencia?id=eq.1&versao=eq.3&select=id"],
        ["POST", "conferencia_log"],
      ]);
      expect(corpoDe(1)).toEqual({ base, decisoes, concluida_por: EMAIL });
      expect(corpoDe(3)).toEqual([{ acao: "concluiu", contrato: "", extrato: "", feito_por: EMAIL }]);

      // A outra pessoa salvou entre a leitura e o apagar: a cópia sai e a conferência continua na tela.
      saiu = "[]";
      chamadas.length = 0;
      expect((await pedir("/api/conferencia/concluir", { versao: 3 })).corpo).toEqual({ erro: "conferencia_mudou" });
      expect(doBanco().at(-1)!.init.method).toBe("DELETE");
      expect(doBanco().at(-1)!.url).toContain("conferencias_concluidas?id=eq.9");
    } finally {
      globalThis.fetch = fetchAntes;
    }
  });

  it("cron da meia-noite apaga a conferência e as concluídas com mais de 7 dias, e só loga se havia algo", async () => {
    const cron = async () => worker.scheduled({ cron: "0 3 * * *" } as ScheduledController, await ambiente());
    banco(200, "[]");
    await cron();
    const urls = doBanco().map((c) => decodeURIComponent(c.url.split("/rest/v1/")[1]));
    expect(urls[0]).toBe("conferencia?id=eq.1&select=id");
    const limite = Date.parse(urls[1].match(/concluida_em=lt\.(.+)&select=id$/)![1]);
    expect(Math.abs(Date.now() - 7 * 864e5 - limite)).toBeLessThan(60_000);
    banco(200, '[{"id":1}]');
    await cron();
    expect(corpoDe(2)).toEqual([{ acao: "limpeza_automatica", contrato: "", extrato: "", feito_por: "limpeza automática" }]);
    // Cópias dos represados concluídos com mais de 7 dias também saem; os represados guardados, nunca.
    const copias = decodeURIComponent(doBanco()[3].url.split("/rest/v1/")[1]);
    expect(Math.abs(Date.now() - 7 * 864e5 - Date.parse(copias.match(/^represados_concluidos\?concluida_em=lt\.(.+)$/)![1]))).toBeLessThan(60_000);
    expect(doBanco().some((c) => c.url.includes("/represados?"))).toBe(false);
  });
});

describe("alertas no Telegram", () => {
  const pedir = async (corpo: unknown, extra: Partial<Ambiente> = { TELEGRAM_TOKEN: "123:abc", TELEGRAM_CHAT_ID: "42" }) => {
    const env = await ambiente(extra);
    const token = await criarSessao(ID, env);
    const headers = { Cookie: `${COOKIE_SESSAO}=${token}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    return worker.fetch(new Request(`${URL_APP}/api/alerta`, { method: "POST", headers, body: JSON.stringify(corpo) }), env);
  };
  const doTelegram = () => chamadas.filter((c) => c.url.startsWith("https://api.telegram.org/"));
  const item = { categoria: "extrato_perdido" as const, contrato: "6469", extrato: "15233", detalhe: "" };

  it("manda ao chat configurado, em texto puro, com quem enviou", async () => {
    expect((await pedir({ tipo: "automatico", itens: [item] })).status).toBe(200);
    const [c] = doTelegram();
    expect(c.url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    const corpo = JSON.parse(c.init.body as string);
    expect(corpo.chat_id).toBe("42");
    expect(corpo).not.toHaveProperty("parse_mode");
    expect(corpo.text).toContain(EMAIL);
    expect(corpo.text).toContain("• contrato 6469, extrato 15233");
    expect(corpo.text).toContain("Provável motivo:");
  });

  it("recusa texto escondido nos números, campo a mais e chamado vazio", async () => {
    expect((await pedir({ tipo: "automatico", itens: [{ ...item, contrato: "Maria da Silva" }] })).status).toBe(400);
    expect((await pedir({ tipo: "automatico", itens: [{ ...item, valor: 100 }] })).status).toBe(400);
    expect((await pedir({ tipo: "manual", contrato: "", texto: "   " })).status).toBe(400);
    expect(doTelegram()).toHaveLength(0);
  });

  it("chamado manual com cópia: mensagem e depois o arquivo JSON; cópia com nome de verdade é recusada", async () => {
    const copia = { contrato: "12655", recibos: [], extratos: [{ proprietario: "Proprietário A", naTela: "na conferência", pagina: 1, numero: "1", competencia: "11/2026", vencimento: "01/12/2026", situacao: "Normal", taxaAdm: null, pago: 100, linhas: [] }] };
    expect((await pedir({ tipo: "manual", contrato: "12655", texto: "sem taxa", copia })).status).toBe(200);
    const [msg, doc] = doTelegram();
    expect(JSON.parse(msg.init.body as string).text).toContain("Cópia dos dados lidos");
    expect(doc.url).toBe("https://api.telegram.org/bot123:abc/sendDocument");
    const form = doc.init.body as FormData;
    expect(form.get("chat_id")).toBe("42");
    const arquivo = form.get("document") as File;
    expect(arquivo.name).toBe("contrato-12655.json");
    expect(JSON.parse(await arquivo.text())).toEqual(copia);
    chamadas.length = 0;
    const comNome = { ...copia, extratos: [{ ...copia.extratos[0], proprietario: "MARIA DA SILVA" }] };
    expect((await pedir({ tipo: "manual", contrato: "12655", texto: "x", copia: comNome })).status).toBe(400);
    expect((await pedir({ tipo: "manual", contrato: "12655", texto: "x", copia: { ...copia, extratos: [{ ...copia.extratos[0], pagamento: {} }] } })).status).toBe(400);
    expect(doTelegram()).toHaveLength(0);
  });

  it("sem o bot configurado ou com o Telegram fora do ar, responde falha_alerta", async () => {
    expect(await (await pedir({ tipo: "manual", contrato: "", texto: "oi" }, {})).json()).toEqual({ erro: "falha_alerta" });
  });

  it("chat: devolve o id da mensagem e só as respostas do responsável às mensagens desta pessoa", async () => {
    const msg = (id: number, chat: number, texto: string, responde: number, original: string) => ({
      message: { message_id: id, date: 1, chat: { id: chat }, text: texto, reply_to_message: { message_id: responde, text: original } },
    });
    const meu = `💬 ${EMAIL} · 04/12/2026 10:00`;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      chamadas.push({ url, init });
      if (url.includes("/auth/v1/admin/users/")) return Response.json(usuaria);
      if (url.endsWith("/sendMessage")) return Response.json({ ok: true, result: { message_id: 7 } });
      if (url.includes("/getUpdates"))
        return Response.json({ ok: true, result: [
          msg(100, 42, "Já vejo", 7, meu),
          msg(101, 99, "de outro chat", 7, meu),
          msg(102, 42, "outra mensagem", 8, meu),
          msg(103, 42, "chamado de outra pessoa", 7, "💬 outra@exemplo.com · 04/12/2026 10:00"),
          msg(104, 42, "/fechar", 7, meu),
        ] });
      return new Response("{}");
    }) as typeof fetch;
    const enviado = (await (await pedir({ tipo: "chat", texto: "oi" })).json()) as { mensagem: number; selado: { ids: number[]; selo: string } };
    expect(enviado).toMatchObject({ ok: true, mensagem: 7, selado: { ids: [7] } });
    const env = await ambiente({ TELEGRAM_TOKEN: "123:abc", TELEGRAM_CHAT_ID: "42" });
    const headers = { Cookie: `${COOKIE_SESSAO}=${await criarSessao(ID, env)}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    const post = (caminho: string, corpo: unknown) => worker.fetch(new Request(`${URL_APP}${caminho}`, { method: "POST", headers, body: JSON.stringify(corpo) }), env);
    const lidas = (await (await post("/api/alerta/respostas", { ids: [7] })).json()) as { respostas: { selado: unknown }[]; fechado: { ids: number[] } };
    // "/fechar" não aparece como resposta: vira o pedido de encerrar.
    expect(lidas.respostas).toMatchObject([{ id: 100, texto: "Já vejo", quando: 1000, selado: { ids: [100] } }]);
    expect(lidas.fechado).toMatchObject({ ids: [104] });
    // Encerrar apaga no Telegram só as mensagens seladas desta pessoa.
    chamadas.length = 0;
    expect((await post("/api/alerta/encerrar", { grupos: [enviado.selado, lidas.respostas[0].selado, lidas.fechado], avisar: true })).status).toBe(200);
    const apagar = chamadas.find((c) => c.url.endsWith("/deleteMessages"))!;
    expect(JSON.parse(apagar.init.body as string)).toEqual({ chat_id: "42", message_ids: [7, 100, 104] });
    expect(chamadas.some((c) => c.url.endsWith("/sendMessage") && (c.init.body as string).includes("encerrou o chamado"))).toBe(true);
    // Selo adulterado (outro id) é recusado e nada é apagado.
    chamadas.length = 0;
    expect((await post("/api/alerta/encerrar", { grupos: [{ ...enviado.selado, ids: [8] }], avisar: false })).status).toBe(400);
    expect(chamadas.some((c) => c.url.endsWith("/deleteMessages"))).toBe(false);
  });

  it("exige login", async () => {
    const r = await worker.fetch(new Request(`${URL_APP}/api/alerta`, { method: "POST", body: "{}" }), await ambiente());
    expect(r.status).toBe(401);
  });

  it("agrupa por categoria, com o motivo uma vez, e monta o chamado manual", () => {
    const auto = montarMensagem({ tipo: "automatico", itens: [item, { ...item, extrato: "2" }] }, "a@b", "02/12/2026 14:32");
    expect(auto.match(/Provável motivo/g)).toHaveLength(1);
    expect(montarMensagem({ tipo: "manual", contrato: "14481", texto: "deveria ser Itaú" }, "a@b", "02/12/2026 14:32")).toBe(
      "📝 Problema avisado por a@b · 02/12/2026 14:32\nContrato: 14481\n\ndeveria ser Itaú\n\n↩️ Responda a esta mensagem para a pessoa ver no app.",
    );
  });
});

describe("área do administrador", () => {
  const OUTRA = "1b7c2f4e-1111-4222-8333-944445555666";
  async function chamar(caminho: string, corpo?: unknown, extra: Partial<Ambiente> = { ADMIN_EMAIL: EMAIL }) {
    const env = await ambiente(extra);
    const token = await criarSessao(ID, env);
    const headers = { Cookie: `${COOKIE_SESSAO}=${token}`, Origin: URL_APP, "X-Requested-With": "plataforma-financeira", "Content-Type": "application/json" };
    const init: RequestInit = corpo === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(corpo) };
    return worker.fetch(new Request(`${URL_APP}${caminho}`, init), env);
  }
  const doAuth = () => chamadas.filter((c) => c.url.includes("/auth/v1/admin/users") && c.init.method);

  it("só o ADMIN_EMAIL vê a área; sem o Secret, ninguém", async () => {
    expect(await (await chamar("/api/eu")).json()).toMatchObject({ admin: true });
    expect(await (await chamar("/api/eu", undefined, {})).json()).toMatchObject({ admin: false });
    expect((await chamar("/api/admin/usuarias", undefined, { ADMIN_EMAIL: "outra@exemplo.com" })).status).toBe(404);
    expect((await chamar("/api/admin/usuarias", { email: "nova@exemplo.com", senha: "12345678" }, {})).status).toBe(404);
    expect(doAuth()).toHaveLength(0);
  });

  it("cria com e-mail confirmado, troca senha e recusa senha curta", async () => {
    outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com" };
    const criada = await chamar("/api/admin/usuarias", { email: "Nova@Exemplo.com", senha: "12345678" });
    expect(await criada.json()).toEqual({ ok: true, email: true });
    // E-mail de boas-vindas com o link do app, sem senha.
    const boasVindas = chamadas.find((c) => c.url.endsWith("/auth/v1/recover"))!;
    expect(JSON.parse(boasVindas.init.body as string)).toEqual({ email: "nova@exemplo.com" });
    expect(JSON.parse(doAuth()[0].init.body as string)).toEqual({ email: "nova@exemplo.com", password: "12345678", email_confirm: true, app_metadata: { trocar_senha: true } });
    // Senha definida pelo administrador para outra pessoa: ela troca no próximo acesso. A própria, não.
    expect((await chamar("/api/admin/usuarias/senha", { id: OUTRA, senha: "abcdefgh" })).status).toBe(200);
    expect(doAuth()[1]).toMatchObject({ init: { method: "PUT" } });
    // E quem já estava logado na conta dela sai na hora (senha vazada).
    expect(JSON.parse(doAuth()[1].init.body as string)).toEqual({ password: "abcdefgh", app_metadata: { trocar_senha: true, sair_antes: expect.any(Number) } });
    expect((await chamar("/api/admin/usuarias/senha", { id: ID, senha: "abcdefgh" })).status).toBe(200);
    expect(JSON.parse(doAuth()[2].init.body as string)).toMatchObject({ app_metadata: { trocar_senha: false } });
    expect(JSON.parse(doAuth()[2].init.body as string).app_metadata).not.toHaveProperty("sair_antes");
    expect((await chamar("/api/admin/usuarias", { email: "x@exemplo.com", senha: "1234" })).status).toBe(400);
  });

  it("reenvia o link do app para o e-mail da conta escolhida (lido do Supabase)", async () => {
    outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com" };
    expect(await (await chamar("/api/admin/usuarias/link", { id: OUTRA })).json()).toEqual({ ok: true, email: true });
    const enviado = chamadas.find((c) => c.url.endsWith("/auth/v1/recover"))!;
    expect(JSON.parse(enviado.init.body as string)).toEqual({ email: "outra@exemplo.com" });
    expect((await chamar("/api/admin/usuarias/link", { id: "nao-e-id" })).status).toBe(400);
    expect((await chamar("/api/admin/usuarias/link", { id: OUTRA }, {})).status).toBe(404);
  });

  it("primeiro acesso: /api/eu avisa e a própria pessoa troca a senha, sem ser administradora", async () => {
    usuaria = { id: ID, email: EMAIL, app_metadata: { provider: "email", trocar_senha: true } };
    expect(await (await chamar("/api/eu", undefined, {})).json()).toMatchObject({ trocarSenha: true });
    expect((await chamar("/api/minha-senha", { senha: "curta" }, {})).status).toBe(400);
    expect((await chamar("/api/minha-senha", { senha: "senhaNova1", id: OUTRA }, {})).status).toBe(400);
    expect((await chamar("/api/minha-senha", { senha: "senhaNova1" }, {})).status).toBe(200);
    const put = doAuth().find((c) => c.init.method === "PUT")!;
    expect(put.url).toContain(ID);
    expect(JSON.parse(put.init.body as string)).toEqual({ password: "senhaNova1", app_metadata: { provider: "email", trocar_senha: false } });
  });

  it("grupos de acesso: sem grupo não vê nada; cada página libera só as suas rotas", async () => {
    usuaria = { id: ID, email: EMAIL };
    expect(await (await chamar("/api/eu", undefined, {})).json()).toMatchObject({ paginas: [] });
    expect((await chamar("/api/conferencia", undefined, {})).status).toBe(403);
    expect((await chamar("/api/represados", undefined, {})).status).toBe(403);
    usuaria = { id: ID, email: EMAIL, app_metadata: { grupos: [GRUPO, "id-que-nao-existe"] } };
    paginasDoGrupo = ["um", "pagina-inventada"];
    expect(await (await chamar("/api/eu", undefined, {})).json()).toMatchObject({ paginas: ["um"] });
    // Página exclusiva da conta, fora dos grupos, soma com as dos grupos.
    usuaria = { id: ID, email: EMAIL, app_metadata: { grupos: [GRUPO], paginas: ["calendario", "inventada"] } };
    expect(await (await chamar("/api/eu", undefined, {})).json()).toMatchObject({ paginas: ["um", "calendario"] });
    expect((await chamar("/api/represados", undefined, {})).status).toBe(200);
    expect((await chamar("/api/represados/apagar", { ids: [1] }, {})).status).toBe(403);
    expect((await chamar("/api/conferencia", undefined, {})).status).toBe(403);
    // Administrador vê tudo, sem consultar os grupos.
    expect(await (await chamar("/api/eu")).json()).toMatchObject({ paginas: ["juntar", "um", "geral", "represados", "calendario", "areas"] });
  });

  it("administrador cria, muda e apaga grupos e põe a pessoa neles", async () => {
    expect((await chamar("/api/admin/grupos", { nome: " Financeiro ", paginas: ["geral", "geral", "um"] })).status).toBe(200);
    const criado = chamadas.find((c) => c.url.endsWith("/rest/v1/grupos_acesso"))!;
    expect(JSON.parse(criado.init.body as string)).toEqual({ nome: "Financeiro", paginas: ["geral", "um"] });
    expect((await chamar("/api/admin/grupos", { nome: "X", paginas: ["admin"] })).status).toBe(400);
    expect((await chamar("/api/admin/grupos/mudar", { id: GRUPO, nome: "Fin", paginas: [] })).status).toBe(200);
    expect(chamadas.at(-1)).toMatchObject({ url: expect.stringContaining(`grupos_acesso?id=eq.${GRUPO}`), init: { method: "PATCH" } });
    expect((await chamar("/api/admin/grupos/apagar", { id: GRUPO })).status).toBe(200);
    expect(chamadas.at(-1)!.init.method).toBe("DELETE");
    outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com", app_metadata: { provider: "email" } };
    expect((await chamar("/api/admin/usuarias/grupos", { id: OUTRA, grupos: [GRUPO] })).status).toBe(200);
    const put = doAuth().find((c) => c.init.method === "PUT")!;
    expect(JSON.parse(put.init.body as string)).toEqual({ app_metadata: { provider: "email", grupos: [GRUPO], paginas: [] } });
    // Nome repetido e quem não é administrador.
    rest = { corpo: "{}", status: 409 };
    expect(await (await chamar("/api/admin/grupos", { nome: "Fin", paginas: [] })).json()).toEqual({ erro: "nome_repetido" });
    expect((await chamar("/api/admin/grupos", { nome: "Y", paginas: [] }, {})).status).toBe(404);
  });

  it("apaga outra usuária, mas não o próprio administrador", async () => {
    outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com" };
    expect((await chamar("/api/admin/usuarias/apagar", { id: ID })).status).toBe(400);
    expect(doAuth().some((c) => c.init.method === "DELETE")).toBe(false);
    expect((await chamar("/api/admin/usuarias/apagar", { id: OUTRA })).status).toBe(200);
    expect(doAuth().find((c) => c.init.method === "DELETE")?.url).toContain(OUTRA);
  });

  describe("administradoras nomeadas pelo principal", () => {
    const PRINCIPAL = "2b7c2f4e-1111-4222-8333-944445555666";
    const NOMEADA = { ADMIN_EMAIL: "chefe@exemplo.com" };
    beforeEach(() => {
      outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com" };
      outras[PRINCIPAL] = { id: PRINCIPAL, email: "chefe@exemplo.com" };
    });

    it("adm master: faz o que o principal faz, menos criar master e mexer no principal ou em outro master", async () => {
      const OUTRO_MASTER = "3c8d3f5e-1111-4222-8333-944445555666";
      usuaria = { id: ID, email: EMAIL, app_metadata: { master: true } };
      outras[OUTRO_MASTER] = { id: OUTRO_MASTER, email: "master2@exemplo.com", app_metadata: { master: true } };
      expect(await (await chamar("/api/eu", undefined, NOMEADA)).json()).toMatchObject({ admin: true, principal: false, master: true });
      expect((await chamar("/api/admin/usuarias/admin", { id: OUTRA, admin: true }, NOMEADA)).status).toBe(200);
      expect((await chamar("/api/admin/usuarias/deslogar", { id: OUTRA }, NOMEADA)).status).toBe(200);
      const antes = doAuth().length;
      for (const [rota, corpo] of [
        ["/api/admin/usuarias/master", { id: OUTRA, admin: true }],
        ["/api/admin/usuarias/senha", { id: PRINCIPAL, senha: "abcdefgh" }],
        ["/api/admin/usuarias/deslogar", { id: PRINCIPAL }],
        ["/api/admin/usuarias/senha", { id: OUTRO_MASTER, senha: "abcdefgh" }],
        ["/api/admin/usuarias/admin", { id: OUTRO_MASTER, admin: false }],
      ] as const)
        expect((await chamar(rota, corpo, NOMEADA)).status, rota).toBe(400);
      expect(doAuth().length).toBe(antes);
    });

    it("deslogar todos do master pula ele, o principal e outro master; só o principal cria master", async () => {
      const OUTRO_MASTER = "3c8d3f5e-1111-4222-8333-944445555666";
      usuaria = { id: ID, email: EMAIL, app_metadata: { master: true } };
      rest = {
        status: 200,
        corpo: "[]",
      };
      const lista = [
        { id: ID, email: EMAIL, app_metadata: { master: true } },
        { id: PRINCIPAL, email: "chefe@exemplo.com" },
        { id: OUTRO_MASTER, email: "master2@exemplo.com", app_metadata: { master: true } },
        { id: OUTRA, email: "outra@exemplo.com" },
      ];
      const fetchAntes = globalThis.fetch;
      globalThis.fetch = (async (url: string, init: RequestInit = {}) =>
        url.includes("admin/users?per_page") ? Response.json({ users: lista }) : fetchAntes(url, init)) as typeof fetch;
      expect((await chamar("/api/admin/usuarias/deslogar-todas", {}, NOMEADA)).status).toBe(200);
      globalThis.fetch = fetchAntes;
      const alvos = doAuth().filter((c) => c.init.method === "PUT").map((c) => c.url.split("/admin/users/")[1]);
      expect(alvos).toEqual([OUTRA]);
      // O principal cria e tira master; tirar o administrador também tira o master.
      usuaria = { id: ID, email: EMAIL };
      expect((await chamar("/api/admin/usuarias/master", { id: OUTRA, admin: true })).status).toBe(200);
      expect(JSON.parse(doAuth().at(-1)!.init.body as string)).toEqual({ app_metadata: { admin: true, master: true } });
      expect((await chamar("/api/admin/usuarias/admin", { id: OUTRA, admin: false })).status).toBe(200);
      expect(JSON.parse(doAuth().at(-1)!.init.body as string)).toEqual({ app_metadata: { admin: false, master: false } });
    });

    it("o principal dá e tira a permissão; não pode mudar a dele", async () => {
      expect((await chamar("/api/admin/usuarias/admin", { id: OUTRA, admin: true })).status).toBe(200);
      expect(JSON.parse(doAuth()[0].init.body as string)).toEqual({ app_metadata: { admin: true } });
      expect((await chamar("/api/admin/usuarias/admin", { id: OUTRA, admin: false })).status).toBe(200);
      expect((await chamar("/api/admin/usuarias/admin", { id: ID, admin: false })).status).toBe(400);
    });

    it("nomeada entra na área e cuida de usuárias comuns, mas não de administradores nem da permissão", async () => {
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true } };
      expect(await (await chamar("/api/eu", undefined, NOMEADA)).json()).toMatchObject({ admin: true, principal: false });
      expect((await chamar("/api/admin/usuarias/senha", { id: OUTRA, senha: "abcdefgh" }, NOMEADA)).status).toBe(200);
      expect((await chamar("/api/admin/usuarias/senha", { id: ID, senha: "abcdefgh" }, NOMEADA)).status).toBe(200); // a própria
      expect((await chamar("/api/admin/usuarias/admin", { id: OUTRA, admin: true }, NOMEADA)).status).toBe(400);
      expect((await chamar("/api/admin/usuarias/senha", { id: PRINCIPAL, senha: "abcdefgh" }, NOMEADA)).status).toBe(400);
      expect((await chamar("/api/admin/usuarias/apagar", { id: PRINCIPAL }, NOMEADA)).status).toBe(400);
      outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com", app_metadata: { admin: true } };
      expect((await chamar("/api/admin/usuarias/apagar", { id: OUTRA }, NOMEADA)).status).toBe(400);
      expect((await chamar("/api/admin/usuarias/senha", { id: OUTRA, senha: "abcdefgh" }, NOMEADA)).status).toBe(400);
      expect(doAuth().filter((c) => c.init.method === "DELETE")).toHaveLength(0);
    });

    it("deslogar: sessão criada antes do corte cai, a nova vale; a permissão de admin da conta continua", async () => {
      const env = await ambiente(NOMEADA);
      const token = await criarSessao(ID, env);
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true, sair_antes: Math.floor(Date.now() / 1000) } };
      expect(await autenticar(comSessao(token), env)).toBeNull();
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true, sair_antes: Math.floor(Date.now() / 1000) - 60 } };
      expect(await autenticar(comSessao(token), env)).toBe(EMAIL);

      outras[OUTRA] = { id: OUTRA, email: "outra@exemplo.com", app_metadata: { provider: "email", admin: true } };
      expect((await chamar("/api/admin/usuarias/deslogar", { id: OUTRA })).status).toBe(200);
      const put = JSON.parse(doAuth().find((c) => c.init.method === "PUT")!.init.body as string);
      expect(put.app_metadata).toMatchObject({ provider: "email", admin: true });
      expect(typeof put.app_metadata.sair_antes).toBe("number");
    });

    it("deslogar é só do principal; deslogar todas pula o próprio principal", async () => {
      expect((await chamar("/api/admin/usuarias/deslogar", { id: ID })).status).toBe(400); // a si mesmo, não
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true } };
      expect((await chamar("/api/admin/usuarias/deslogar", { id: OUTRA }, NOMEADA)).status).toBe(400);
      expect((await chamar("/api/admin/usuarias/deslogar-todas", {}, NOMEADA)).status).toBe(400);
      expect(doAuth().filter((c) => c.init.method === "PUT")).toHaveLength(0);

      usuaria = { id: ID, email: EMAIL };
      rest = { status: 200, corpo: JSON.stringify({ users: [{ id: ID, email: EMAIL }, { id: OUTRA, email: "outra@exemplo.com" }, { id: PRINCIPAL, email: "chefe@exemplo.com" }] }) };
      expect((await chamar("/api/admin/usuarias/deslogar-todas", {})).status).toBe(200);
      const alvos = doAuth().filter((c) => c.init.method === "PUT").map((c) => c.url.split("/admin/users/")[1]);
      expect(alvos.sort()).toEqual([OUTRA, PRINCIPAL].sort());
    });

    it("limpar o banco: só principal e master; apaga a conferência e/ou os represados", async () => {
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true } };
      expect((await chamar("/api/admin/limpar", { conferencia: true, represados: true }, NOMEADA)).status).toBe(400);
      expect(doBanco()).toEqual([]);
      usuaria = { id: ID, email: EMAIL, app_metadata: { master: true } };
      expect((await chamar("/api/admin/limpar", { conferencia: false, represados: false }, NOMEADA)).status).toBe(400);
      rest = { status: 200, corpo: '[{"id":1}]' };
      expect((await chamar("/api/admin/limpar", { conferencia: true, represados: true }, NOMEADA)).status).toBe(200);
      const urls = doBanco().map((c) => c.url.split("/rest/v1/")[1]);
      expect(urls).toEqual(["conferencia?id=eq.1&select=id", "conferencias_concluidas?id=gt.0&select=id", "conferencia_log", "represados?id=gt.0", "represados_concluidos?id=gt.0"]);
      expect(JSON.parse(doBanco()[2].init.body as string)).toEqual([{ acao: "limpou_admin", contrato: "", extrato: "", feito_por: EMAIL }]);
      expect(doBanco()[3].init.method).toBe("DELETE");
      expect(new Headers(doBanco()[3].init.headers).get("X-Usuario")).toBe(EMAIL);
    });

    it("devolver aos represados: qualquer administrador; documento que já está no banco não entra de novo", async () => {
      const R1 = { contrato: "10", n: 1 };
      const P1 = { contrato: "10", n: 2 };
      let copias = [{ base: { recibos: [R1], repasses: [P1, P1], anteriores: [] } }];
      const fetchAntes = globalThis.fetch;
      globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
        if (!init.method && url.includes("represados_concluidos?id=eq.4&select=base")) {
          chamadas.push({ url, init });
          return Response.json(copias);
        }
        if (!init.method && url.endsWith("represados?select=tipo,dados")) {
          chamadas.push({ url, init });
          return Response.json([{ tipo: "recibo", dados: R1 }]);
        }
        return fetchAntes(url, init);
      }) as typeof fetch;
      try {
        usuaria = { id: ID, email: EMAIL };
        expect((await chamar("/api/admin/represados-concluidos/devolver", { id: 4 }, NOMEADA)).status).toBe(404); // não é administrador
        usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true } };
        expect((await chamar("/api/admin/represados-concluidos/devolver", { id: "4" }, NOMEADA)).status).toBe(400);
        expect(doBanco()).toEqual([]);
        const r = await chamar("/api/admin/represados-concluidos/devolver", { id: 4 }, NOMEADA);
        expect(await r.json()).toEqual({ ok: true, devolvidos: 1 });
        expect(doBanco().map((c) => [c.init.method ?? "GET", c.url.split("/rest/v1/")[1]])).toEqual([
          ["GET", "represados_concluidos?id=eq.4&select=base"],
          ["GET", "represados?select=tipo,dados"],
          ["POST", "represados"],
          ["DELETE", "represados_concluidos?id=eq.4"],
        ]);
        expect(JSON.parse(doBanco()[2].init.body as string)).toEqual([{ tipo: "repasse", dados: P1, guardado_por: EMAIL }]);
        // Já devolvida (outra pessoa foi antes): nada muda.
        copias = [];
        chamadas.length = 0;
        expect(await (await chamar("/api/admin/represados-concluidos/devolver", { id: 4 }, NOMEADA)).json()).toEqual({ ok: true, devolvidos: 0 });
        expect(doBanco().map((c) => c.init.method ?? "GET")).toEqual(["GET"]);
      } finally {
        globalThis.fetch = fetchAntes;
      }
    });

    it("pedir para apagar: Telegram com link assinado; só principal/master apaga pelo link, e só os ids dele", async () => {
      const TG = { ...NOMEADA, TELEGRAM_TOKEN: "123:abc", TELEGRAM_CHAT_ID: "42" };
      usuaria = { id: ID, email: EMAIL, app_metadata: { paginas: ["represados"] } };
      rest = { status: 200, corpo: '[{"id":5,"contrato":"123"},{"id":7,"contrato":"123"}]' };
      expect((await chamar("/api/represados/pedir-apagar", { ids: [5, 7] }, TG)).status).toBe(200);
      const tg = chamadas.find((c) => c.url.includes("api.telegram.org"))!;
      const msg = JSON.parse(tg.init.body as string);
      expect(msg.text).toContain("Contratos: 123");
      const link: string = msg.reply_markup.inline_keyboard[0][0].url;
      expect(link.startsWith(`${URL_APP}/#apagar=`)).toBe(true);
      const token = link.split("#apagar=")[1];

      chamadas.length = 0;
      expect((await chamar("/api/admin/apagar-pedido", { token }, TG)).status).toBe(404); // não é administrador
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: true } };
      expect((await chamar("/api/admin/apagar-pedido", { token }, TG)).status).toBe(400); // comum, não
      usuaria = { id: ID, email: EMAIL, app_metadata: { master: true } };
      const [h, p, a] = token.split(".");
      const outro = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/")));
      const forjado = [h, btoa(JSON.stringify({ ...outro, ids: [1, 2, 3] })).replace(/=+$/, ""), a].join(".");
      expect((await chamar("/api/admin/apagar-pedido", { token: forjado }, TG)).status).toBe(400);
      expect(doBanco()).toEqual([]);
      const linhas = JSON.stringify([{ id: 5, tipo: "repasse", dados: { contrato: "123" } }, { id: 7, tipo: "recibo", dados: { contrato: "123" } }]);
      rest = { status: 200, corpo: linhas };
      expect((await chamar("/api/admin/apagar-pedido", { token }, TG)).status).toBe(200);
      const apagou = [["GET", "represados?select=id,tipo,dados"], ["POST", "represados_concluidos"], ["DELETE", "represados?id=in.(5,7)&select=id"]];
      expect(doBanco().map((c) => [c.init.method ?? "GET", c.url.split("/rest/v1/")[1]])).toEqual(apagou);

      // "/apagar" respondido no Telegram em cima do pedido: o cron de cada 30 minutos apaga os ids do link.
      const env = await ambiente(TG);
      const atualizacoes = (texto: string, chat = "42", url = link) => [
        { message: { text: texto, chat: { id: Number(chat) }, reply_to_message: { message_id: 9, reply_markup: { inline_keyboard: [[{ text: "x", url }]] } } } },
      ];
      let pendentes = atualizacoes("/apagar");
      const fetchAntes = globalThis.fetch;
      globalThis.fetch = (async (url: string, init: RequestInit = {}) =>
        url.includes("/getUpdates") ? Response.json({ result: pendentes }) : fetchAntes(url, init)) as typeof fetch;
      try {
        const cron = () => worker.scheduled({ cron: "*/30 * * * *" } as ScheduledController, env);
        chamadas.length = 0;
        rest = { status: 200, corpo: linhas };
        await cron();
        expect(doBanco().slice(0, 3).map((c) => [c.init.method ?? "GET", c.url.split("/rest/v1/")[1]])).toEqual(apagou);
        expect(new Headers(doBanco()[2].init.headers).get("X-Usuario")).toBe("Telegram (responsável)");
        expect(JSON.parse(chamadas.find((c) => c.url.includes("sendMessage"))!.init.body as string).text).toContain("Apagados 2");
        // Já apagado: a mesma resposta (ainda pendente) não avisa de novo.
        chamadas.length = 0;
        rest = { status: 200, corpo: "[]" };
        await cron();
        expect(chamadas.some((c) => c.url.includes("sendMessage"))).toBe(false);
        expect(doBanco().filter((c) => !c.url.includes("/chat?")).map((c) => c.init.method ?? "GET")).toEqual(["GET"]); // sem cópia repetida
        // Outro chat, outro texto ou link alterado: nada vai ao banco.
        for (pendentes of [atualizacoes("/apagar", "99"), atualizacoes("ok"), atualizacoes("/apagar", "42", link + "x")]) {
          chamadas.length = 0;
          await cron();
          expect(doBanco().filter((c) => !c.url.includes("/chat?"))).toEqual([]);
        }
      } finally {
        globalThis.fetch = fetchAntes;
      }
    });

    it("sem a permissão (ou tirada), volta a não ver a área", async () => {
      usuaria = { id: ID, email: EMAIL, app_metadata: { admin: false } };
      expect((await chamar("/api/admin/usuarias", undefined, NOMEADA)).status).toBe(404);
      expect(await (await chamar("/api/eu", undefined, NOMEADA)).json()).toMatchObject({ admin: false });
    });
  });
});
