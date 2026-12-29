import { Conta, MAX_BYTES_ARQUIVO_CHAT, type CopiaContrato, PedidoConversa, PedidoMensagem, PedidoContas, PAGINAS, type Pagina, PedidoGrupo, PedidoGruposDaUsuaria, PedidoMudarGrupo, PedidoAdmin, PedidoConcluir, PedidoLimpar, PedidoPedirApagar, PedidoApagarPeloLink, PedidoAlerta, PedidoEncerrar, PedidoRespostas, PedidoMinhaSenha, PedidoApagar, PedidoDevolver, PedidoConferencia, PedidoGuardar, PedidoNovaUsuaria, PedidoSenha, PedidoUsuaria, type CodigoErro } from "../shared/contrato";
import { apagarGrupo, criarGrupo, ErroNomeRepetido, listarGrupos, mudarGrupo, paginasDosGrupos } from "./grupos";
import { apagarUsuaria, buscarUsuaria, criarUsuaria, definirAdmin, definirGrupos, definirMaster, deslogar, ehPrincipal, ErroUsuaria, lerLogs, listarUsuarias, mandarBoasVindas, trocarSenha } from "./admin";
import { tipoDoArquivo, buscarRespostas, encerrarChamado, enviarAlerta, ErroAlerta, ErroSelo } from "./alerta";
import type { Ambiente } from "./ambiente";
import { autenticarComPapel } from "./auth";
import { apagarConferencia, concluirConferencia, DIAS_CONCLUIDAS, ErroConflito, lerConferencia, listarConcluidas, registrarConflito, salvarConferencia } from "./conferencia";
import { abrirConversa, apagarMensagensAntigas, contarNaoLidas, enviarArquivo, enviarMensagem, lerArquivo, listarConversas, receberDoTelegram } from "./chat";
import { apagarConta, criarContas, listarContas, mudarConta } from "./contas";
import { confirmarCodigo, entrar } from "./login";
import { apagarPedidosRespondidos, apagarRepresados, apagarRepresadosConcluidos, apagarTodosRepresados, devolverRepresados, listarRepresadosConcluidos, pedirApagarRepresados, ErroBanco, guardarRepresados, listarRepresados } from "./represados";
import { erro, json, requisicaoDoApp, respostaArquivo } from "./resposta";
import { apagarSessao, lerPedidoApagar } from "./sessao";

// Maior pedido: a conferência do dia (~400 extratos e recibos lidos, mais os lotes anteriores).
const MAX_BYTES_CORPO = 4 * 1024 * 1024;

/** Lê o JSON do corpo com limite de tamanho; devolve o código de erro quando não dá. */
async function lerCorpo(request: Request): Promise<{ corpo: unknown } | { codigo: CodigoErro }> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BYTES_CORPO) return { codigo: "texto_muito_extenso" };
  // Conta bytes (acento ocupa mais de um), não caracteres.
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES_CORPO) return { codigo: "texto_muito_extenso" };
  try {
    return { corpo: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { codigo: "requisicao_invalida" };
  }
}

export default {
  async fetch(request: Request, env: Ambiente): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/auth/")) {
        if (request.method !== "POST" || !requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        const ip = request.headers.get("CF-Connecting-IP") ?? "local";
        if (!(await env.LIMITADOR.limit({ key: `auth:${ip}` })).success) return erro("limite_requisicoes");

        if (url.pathname === "/auth/entrar") return await entrar(request, env);
        if (url.pathname === "/auth/codigo") return await confirmarCodigo(request, env);
        if (url.pathname === "/auth/sair") return json({ ok: true }, 200, { "Set-Cookie": apagarSessao() });
        return json({ erro: "requisicao_invalida" }, 404);
      }

      const quem = await autenticarComPapel(request, env);
      if (!quem) return erro("nao_autenticado");
      const usuario = quem.email;
      const principal = ehPrincipal(env, usuario);
      // Adm master: os poderes do principal (só não cria nem tira outro master, e não mexe no principal nem em outro master).
      const chefe = principal || quem.master;
      const admin = chefe || quem.nomeada;
      // Páginas liberadas: administradores veem todas; as outras pessoas, as dos grupos de acesso mais as exclusivas da conta.
      let liberadas: Pagina[] | null = null;
      const paginas = async () =>
        (liberadas ??= admin ? [...PAGINAS] : ((g) => PAGINAS.filter((p) => g.includes(p) || quem.paginas.includes(p)))(await paginasDosGrupos(env, quem.grupos)));
      const libera = async (...ps: Pagina[]) => (await paginas()).some((p) => ps.includes(p));

      // Base da Conferência de áreas (public/dados): dados públicos da Prefeitura, mas só para quem tem a página.
      if (url.pathname.startsWith("/dados/")) {
        if (request.method !== "GET") return erro("requisicao_invalida");
        if (!(await libera("areas"))) return erro("sem_permissao");
        const arquivo = await env.ASSETS.fetch(request);
        const resposta = new Response(arquivo.body, arquivo);
        resposta.headers.set("Cache-Control", "private, no-cache");
        return resposta;
      }

      if (url.pathname === "/api/eu" && request.method === "GET") {
        // Falha na contagem do chat não pode tirar ninguém do app.
        const contar = async () => {
          if (quem.id) await receberDoTelegram(env, quem.id).catch(() => undefined);
          return contarNaoLidas(env, quem.id, admin);
        };
        const [liberadasAgora, chatNovas] = await Promise.all([paginas(), contar().catch(() => 0)]);
        return json({ usuario, desenvolvimento: env.AMBIENTE === "desenvolvimento", admin, principal, master: quem.master && !principal, trocarSenha: quem.trocarSenha, paginas: liberadasAgora, chatNovas });
      }

      // A própria pessoa troca a senha (obrigatório depois de uma senha definida pelo administrador).
      if (url.pathname === "/api/minha-senha" && request.method === "POST") {
        if (!requisicaoDoApp(request, url) || !quem.id) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `senha:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoMinhaSenha.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        await trocarSenha(env, { id: quem.id, senha: pedido.data.senha }, false);
        return json({ ok: true });
      }

      if (url.pathname.startsWith("/api/admin/")) {
        // Quem não é administrador recebe 404, como se a rota não existisse.
        if (!admin) return json({ erro: "requisicao_invalida" }, 404);
        if (request.method === "GET") {
          if (url.pathname === "/api/admin/usuarias") return json(await listarUsuarias(env));
          if (url.pathname === "/api/admin/logs") return json(await lerLogs(env));
          if (url.pathname === "/api/admin/conferencias") return json(await listarConcluidas(env));
          if (url.pathname === "/api/admin/represados-concluidos") return json(await listarRepresadosConcluidos(env));
          if (url.pathname === "/api/admin/grupos") return json(await listarGrupos(env));
          return json({ erro: "requisicao_invalida" }, 404);
        }
        if (request.method !== "POST" || !requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `admin:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        if (url.pathname.startsWith("/api/admin/grupos")) {
          if (url.pathname === "/api/admin/grupos") {
            const pedido = PedidoGrupo.safeParse(lido.corpo);
            if (!pedido.success) return erro("requisicao_invalida");
            await criarGrupo(env, pedido.data);
          } else if (url.pathname === "/api/admin/grupos/mudar") {
            const pedido = PedidoMudarGrupo.safeParse(lido.corpo);
            if (!pedido.success) return erro("requisicao_invalida");
            await mudarGrupo(env, pedido.data);
          } else if (url.pathname === "/api/admin/grupos/apagar") {
            const pedido = PedidoUsuaria.safeParse(lido.corpo);
            if (!pedido.success) return erro("requisicao_invalida");
            await apagarGrupo(env, pedido.data.id);
          } else return json({ erro: "requisicao_invalida" }, 404);
          return json({ ok: true });
        }
        if (url.pathname === "/api/admin/limpar") {
          // Só o principal e os masters; administrador comum recebe o mesmo erro de pedido inválido.
          const pedido = PedidoLimpar.safeParse(lido.corpo);
          if (!pedido.success || !chefe) return erro("requisicao_invalida");
          if (pedido.data.conferencia) await apagarConferencia(env, usuario);
          if (pedido.data.represados) await apagarTodosRepresados(env, usuario);
          return json({ ok: true });
        }
        if (url.pathname === "/api/admin/represados-concluidos/devolver") {
          // Qualquer administrador: a caixa concluída volta para a página Represados.
          const pedido = PedidoDevolver.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          return json({ ok: true, devolvidos: await devolverRepresados(env, pedido.data.id, usuario) });
        }
        if (url.pathname === "/api/admin/apagar-pedido") {
          // Link do Telegram ("Pedir para apagar"): só o principal e os masters, e só os ids assinados no link.
          const pedido = PedidoApagarPeloLink.safeParse(lido.corpo);
          const assinado = pedido.success ? await lerPedidoApagar(pedido.data.token, env) : null;
          if (!assinado || !chefe) return erro("requisicao_invalida");
          await apagarRepresados(env, { ids: assinado.ids }, usuario);
          return json({ ok: true });
        }
        if (url.pathname === "/api/admin/usuarias") {
          const pedido = PedidoNovaUsuaria.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await criarUsuaria(env, pedido.data);
          return json({ ok: true, email: await mandarBoasVindas(env, pedido.data.email) });
        } else {
          // A conta do principal, ninguém mexe; a de um master, só o principal; a de administrador comum, o principal e os
          // masters. Cada um troca a própria senha.
          const podeMexerEm = (alvo: { email: string; admin: boolean; master: boolean }) => {
            const alvoPrincipal = ehPrincipal(env, alvo.email);
            const propria = alvo.email.toLowerCase() === usuario.toLowerCase();
            return { alvoPrincipal, propria, podeMexer: propria || (!alvoPrincipal && (principal || (chefe && !alvo.master) || !alvo.admin)) };
          };
          const conferir = async (id: string) => {
            const alvo = await buscarUsuaria(env, id);
            return alvo ? podeMexerEm(alvo) : null;
          };
          if (url.pathname === "/api/admin/usuarias/senha") {
            const pedido = PedidoSenha.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            if (!pedido.success || !alvo?.podeMexer) return erro("requisicao_invalida");
            await trocarSenha(env, pedido.data, !alvo.propria);
          } else if (url.pathname === "/api/admin/usuarias/apagar") {
            const pedido = PedidoUsuaria.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            // Ninguém apaga a si mesmo (ficaria trancado fora).
            if (!pedido.success || !alvo?.podeMexer || alvo.propria) return erro("requisicao_invalida");
            await apagarUsuaria(env, pedido.data);
          } else if (url.pathname === "/api/admin/usuarias/link") {
            // Reenvia o e-mail com o link do app; o endereço vem do Supabase, não do pedido.
            const pedido = PedidoUsuaria.safeParse(lido.corpo);
            const alvo = pedido.success ? await buscarUsuaria(env, pedido.data.id) : null;
            if (!alvo) return erro("requisicao_invalida");
            return json({ ok: true, email: await mandarBoasVindas(env, alvo.email) });
          } else if (url.pathname === "/api/admin/usuarias/deslogar") {
            // Só o principal e os masters; ninguém desloga a si mesmo por aqui (tem o "Sair").
            const pedido = PedidoUsuaria.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            if (!pedido.success || !chefe || !alvo?.podeMexer || alvo.propria) return erro("requisicao_invalida");
            await deslogar(env, pedido.data.id);
          } else if (url.pathname === "/api/admin/usuarias/deslogar-todas") {
            if (!chefe) return erro("requisicao_invalida");
            const contas = (await listarUsuarias(env)).filter((u) => {
              const alvo = podeMexerEm(u);
              return alvo.podeMexer && !alvo.propria;
            });
            await Promise.all(contas.map((u) => deslogar(env, u.id)));
          } else if (url.pathname === "/api/admin/usuarias/grupos") {
            const pedido = PedidoGruposDaUsuaria.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            if (!pedido.success || !alvo?.podeMexer) return erro("requisicao_invalida");
            await definirGrupos(env, pedido.data.id, pedido.data.grupos, pedido.data.paginas);
          } else if (url.pathname === "/api/admin/usuarias/admin") {
            const pedido = PedidoAdmin.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            if (!pedido.success || !chefe || !alvo?.podeMexer || alvo.propria) return erro("requisicao_invalida");
            await definirAdmin(env, pedido.data);
          } else if (url.pathname === "/api/admin/usuarias/master") {
            // Só o principal cria ou tira um master.
            const pedido = PedidoAdmin.safeParse(lido.corpo);
            const alvo = pedido.success ? await conferir(pedido.data.id) : null;
            if (!pedido.success || !principal || !alvo || alvo.alvoPrincipal || alvo.propria) return erro("requisicao_invalida");
            await definirMaster(env, pedido.data);
          } else return json({ erro: "requisicao_invalida" }, 404);
        }
        return json({ ok: true });
      }

      // Represados: a lista e o guardar servem à conferência (Repasses únicos/juntados) e à página Represados;
      // concluir e apagar, só à página Represados. A conferência do dia é de "Repasses juntados".
      if (url.pathname.startsWith("/api/represados")) {
        const apagar = url.pathname === "/api/represados/apagar" || url.pathname === "/api/represados/pedir-apagar";
        if (!(await (apagar ? libera("represados") : libera("um", "geral", "represados")))) return erro("sem_permissao");
        // "Concluir e apagar do banco" só para administradores; os outros usam "Pedir para apagar" (07/12/2026).
        if (url.pathname === "/api/represados/apagar" && !admin) return erro("sem_permissao");
      }
      if (url.pathname.startsWith("/api/conferencia") && !(await libera("geral"))) return erro("sem_permissao");

      if (url.pathname === "/api/represados" && request.method === "GET") {
        return json(await listarRepresados(env));
      }

      if (url.pathname === "/api/represados/pedir-apagar" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `alerta:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoPedirApagar.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        await pedirApagarRepresados(env, pedido.data, usuario, url.origin);
        return json({ ok: true });
      }

      if ((url.pathname === "/api/represados" || url.pathname === "/api/represados/apagar") && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `represados:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        if (url.pathname === "/api/represados") {
          const pedido = PedidoGuardar.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await guardarRepresados(env, pedido.data, usuario);
        } else {
          const pedido = PedidoApagar.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await apagarRepresados(env, pedido.data, usuario);
        }
        return json({ ok: true });
      }

      if (url.pathname === "/api/conferencia" && request.method === "GET") {
        const v = url.searchParams.get("versao");
        if (v !== null && !/^[1-9][0-9]{0,9}$/.test(v)) return erro("requisicao_invalida");
        return json(await lerConferencia(env, v === null ? null : Number(v)));
      }

      if (url.pathname === "/api/conferencia/concluir" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoConcluir.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        try {
          await concluirConferencia(env, pedido.data.versao, usuario);
          return json({ ok: true });
        } catch (e) {
          if (!(e instanceof ErroConflito)) throw e;
          return erro("conferencia_mudou");
        }
      }

      if (url.pathname === "/api/conferencia" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        // Limitador próprio: cada clique na conferência salva (o geral, 10/min, travaria).
        if (!(await env.LIMITADOR_CONFERENCIA.limit({ key: `conferencia:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoConferencia.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        try {
          return json({ versao: await salvarConferencia(env, pedido.data, usuario) });
        } catch (e) {
          if (!(e instanceof ErroConflito)) throw e;
          await registrarConflito(env, usuario).catch(() => undefined);
          return erro("conferencia_mudou");
        }
      }

      // Calendário de contas: só com a página liberada.
      if (url.pathname.startsWith("/api/contas")) {
        if (!(await libera("calendario"))) return erro("sem_permissao");
        if (url.pathname === "/api/contas" && request.method === "GET") return json(await listarContas(env));
        if (request.method !== "POST" || !requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        // Limitador da conferência: marcar paga é clique a clique.
        if (!(await env.LIMITADOR_CONFERENCIA.limit({ key: `contas:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        if (url.pathname === "/api/contas") {
          const pedido = PedidoContas.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await criarContas(env, pedido.data.contas);
        } else if (url.pathname === "/api/contas/mudar") {
          const pedido = Conta.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await mudarConta(env, pedido.data);
        } else if (url.pathname === "/api/contas/apagar") {
          const pedido = PedidoUsuaria.safeParse(lido.corpo);
          if (!pedido.success) return erro("requisicao_invalida");
          await apagarConta(env, pedido.data.id);
        } else return json({ erro: "requisicao_invalida" }, 404);
        return json({ ok: true });
      }

      // Chat com a administração: uma conversa por conta. Quem não é administrador só alcança a própria (id da sessão).
      if (url.pathname.startsWith("/api/chat")) {
        if (url.pathname === "/api/chat" && request.method === "GET") return admin ? json(await listarConversas(env, quem.id)) : erro("sem_permissao");
        if (url.pathname === "/api/chat/arquivo") {
          const enviando = request.method === "POST";
          if (!enviando && request.method !== "GET") return erro("requisicao_invalida");
          if (!quem.id || (enviando && !requisicaoDoApp(request, url, "application/octet-stream"))) return erro("requisicao_invalida");
          if (!(await (enviando ? env.LIMITADOR : env.LIMITADOR_CONFERENCIA).limit({ key: `chat-arquivo:${usuario}` })).success) return erro("limite_requisicoes");
          if (!enviando) {
            const id = url.searchParams.get("id") ?? "";
            const arquivo = /^[1-9][0-9]{0,14}$/.test(id) ? await lerArquivo(env, Number(id), admin ? null : quem.id) : null;
            if (!arquivo) return json({ erro: "requisicao_invalida" }, 404);
            return respostaArquivo(request, arquivo.bytes, arquivo.mime);
          }
          const pedido = PedidoConversa.safeParse({ pessoa: url.searchParams.get("pessoa") ?? undefined });
          if (!pedido.success || (!admin && pedido.data.pessoa)) return erro("requisicao_invalida");
          if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BYTES_ARQUIVO_CHAT) return erro("arquivo_recusado");
          const bytes = new Uint8Array(await request.arrayBuffer());
          const a = bytes.length <= MAX_BYTES_ARQUIVO_CHAT ? tipoDoArquivo(bytes) : null;
          if (!a) return erro("arquivo_recusado");
          const pessoa = pedido.data.pessoa ?? quem.id;
          const respondendo = pessoa !== quem.id;
          const alvo = respondendo ? await buscarUsuaria(env, pessoa) : null;
          if (respondendo && !alvo) return erro("requisicao_invalida");
          await enviarArquivo(env, { pessoa, autor: usuario, de_admin: respondendo }, bytes, a, alvo?.email);
          return json({ ok: true });
        }
        if (request.method !== "POST" || !requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR_CONFERENCIA.limit({ key: `chat:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const enviar = url.pathname === "/api/chat";
        if (!enviar && url.pathname !== "/api/chat/abrir") return json({ erro: "requisicao_invalida" }, 404);
        const pedido = (enviar ? PedidoMensagem : PedidoConversa).safeParse(lido.corpo);
        if (!pedido.success || (!admin && pedido.data.pessoa)) return erro("requisicao_invalida");
        const pessoa = pedido.data.pessoa ?? quem.id;
        if (!pessoa) return erro("requisicao_invalida");
        // Na própria conversa ("Avisar um problema"), administrador escreve como qualquer pessoa.
        const respondendo = pessoa !== quem.id;
        if (!enviar) {
          await receberDoTelegram(env, pessoa).catch(() => undefined);
          return json(await abrirConversa(env, pessoa, respondendo));
        }
        const { texto, copia } = pedido.data as { texto: string; copia?: CopiaContrato };
        if (respondendo && (copia || !(await buscarUsuaria(env, pessoa)))) return erro("requisicao_invalida");
        await enviarMensagem(env, { pessoa, autor: usuario, de_admin: respondendo, texto }, copia);
        return json({ ok: true });
      }

      if (url.pathname === "/api/alerta" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `alerta:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoAlerta.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        return json({ ok: true, ...(await enviarAlerta(env, pedido.data, usuario)) });
      }

      if (url.pathname === "/api/alerta/respostas" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR_CONFERENCIA.limit({ key: `respostas:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoRespostas.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        return json(await buscarRespostas(env, pedido.data.ids, usuario));
      }

      if (url.pathname === "/api/alerta/encerrar" && request.method === "POST") {
        if (!requisicaoDoApp(request, url)) return erro("requisicao_invalida");
        if (!(await env.LIMITADOR.limit({ key: `encerrar:${usuario}` })).success) return erro("limite_requisicoes");
        const lido = await lerCorpo(request);
        if ("codigo" in lido) return erro(lido.codigo);
        const pedido = PedidoEncerrar.safeParse(lido.corpo);
        if (!pedido.success) return erro("requisicao_invalida");
        try {
          await encerrarChamado(env, pedido.data, usuario);
        } catch (e) {
          if (e instanceof ErroSelo) return erro("requisicao_invalida");
          throw e;
        }
        return json({ ok: true });
      }

      return json({ erro: "requisicao_invalida" }, 404);
    } catch (e) {
      const codigo =
        e instanceof ErroUsuaria ? "usuaria_recusada" : e instanceof ErroNomeRepetido ? "nome_repetido" : e instanceof ErroBanco ? "falha_banco" : e instanceof ErroAlerta ? "falha_alerta" : "interno";
      // Somente a categoria. Nunca registrar corpo, texto, senha ou mensagens de exceção.
      console.error(JSON.stringify({ evento: "erro_api", rota: url.pathname, codigo }));
      return erro(codigo);
    }
  },

  async scheduled(controle: ScheduledController, env: Ambiente): Promise<void> {
    // A cada 30 minutos: "/apagar" respondido no Telegram em cima de um pedido de apagar represados, e as respostas do
    // chat (o Telegram só as guarda por 24 h, e a pessoa pode não abrir o app nesse tempo).
    if (controle.cron !== "0 3 * * *") {
      await apagarPedidosRespondidos(env).catch(() => console.error(JSON.stringify({ evento: "erro_cron", codigo: "falha_apagar_telegram" })));
      await receberDoTelegram(env).catch(() => console.error(JSON.stringify({ evento: "erro_cron", codigo: "falha_chat_telegram" })));
      return;
    }
    // Meia-noite de Brasília: a conferência do dia não passa para o dia seguinte (os represados ficam).
    // Também conta como atividade e impede o Supabase grátis de pausar.
    const falhou = () => console.error(JSON.stringify({ evento: "erro_cron", codigo: "falha_banco" }));
    await apagarConferencia(env).catch(falhou);
    // As cópias das caixas dos represados concluídas também ficam só DIAS_CONCLUIDAS dias.
    await apagarRepresadosConcluidos(env, DIAS_CONCLUIDAS).catch(falhou);
    await apagarMensagensAntigas(env, 7).catch(falhou);
  },
};
