import { LIMITES } from "../../shared/contrato";
import { lerPdf } from "../pdf/extrair";
import { desescapar, doZip } from "../planilha";

/** Texto do .docx (um parágrafo por linha), sem biblioteca: o .docx é um zip com word/document.xml. */
async function lerDocx(arquivo: File): Promise<string> {
  // Word com senha ou estragado não é zip: o erro do leitor ("zip", ou em inglês) não serve para a pessoa.
  const xml = await doZip(new Uint8Array(await arquivo.arrayBuffer()), (n) => n === "word/document.xml").then(
    (a) => a.get("word/document.xml"),
    () => undefined,
  );
  if (!xml) throw new Error("Não consegui ler o Word (.docx). Se ele tiver senha, tire a senha e tente de novo.");
  return desescapar(
    xml
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:br\b[^>]*\/>|<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

export async function lerArquivo(arquivo: File): Promise<string> {
  if (arquivo.size > LIMITES.bytesPorArquivo) throw new Error(`Arquivo acima do limite de ${LIMITES.bytesPorArquivo / 1024 / 1024} MB.`);
  if (/\.pdf$/i.test(arquivo.name)) return (await lerPdf(arquivo)).paginas.map((p) => p.texto).join("\n");
  if (/\.docx$/i.test(arquivo.name)) return lerDocx(arquivo);
  if (/\.txt$/i.test(arquivo.name)) {
    // Texto de verdade: UTF-8 ou Windows-1252, sem caracteres de controle.
    const bytes = await arquivo.arrayBuffer();
    const texto = (() => {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return new TextDecoder("windows-1252").decode(bytes); // .txt salvo pelo Bloco de Notas antigo
      }
    })();
    if (!/[\0-\x08\x0e-\x1f]/.test(texto)) return texto; // caracteres de controle = binário renomeado
  }
  throw new Error("Só aceito PDF, Word (.docx) ou texto (.txt).");
}
