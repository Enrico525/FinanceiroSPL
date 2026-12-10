import type { Pagina } from "../shared/contrato";

/** Páginas da lateral, na ordem. Os grupos de acesso liberam cada uma (a página Administrador é à parte). */
export const PAGINAS: { id: Pagina; nome: string; descricao: string }[] = [
  { id: "juntar", nome: "Juntar PDF", descricao: "Vários extratos de repasse em um PDF só" },
  { id: "um", nome: "Repasses únicos", descricao: "Recibos ficam carregados; confira um ou vários extratos por vez" },
  { id: "geral", nome: "Repasses juntados", descricao: "Todos os recibos × todos os extratos (ou o PDF juntado)" },
  { id: "represados", nome: "Represados", descricao: "Repasses segurados a pedido do proprietário: confira e conclua" },
  { id: "calendario", nome: "Calendário de contas", descricao: "Contas a pagar por data" },
  { id: "areas", nome: "Conferência de áreas", descricao: "Área, SQL e zoneamento de terrenos de São Paulo por endereço" },
];
