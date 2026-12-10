import { describe, expect, it } from "vitest";
import { lerArquivo } from "./arquivo";

const recusa = /Só aceito PDF, Word/;

describe("lerArquivo (Conferência de áreas)", () => {
  it("lê .txt em UTF-8 e em Windows-1252", async () => {
    expect(await lerArquivo(new File(["Rua Frei Caneca 569\nAv. São João, 1"], "lista.txt"))).toContain("São João");
    expect(await lerArquivo(new File([new Uint8Array([0x53, 0xe3, 0x6f])], "antigo.TXT"))).toBe("São");
  });

  it("recusa binário renomeado para .txt", async () => {
    await expect(lerArquivo(new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03])], "programa.txt"))).rejects.toThrow(recusa);
  });

  it("recusa outros tipos, mesmo com texto dentro", async () => {
    for (const nome of ["programa.exe", "pagina.html", "planilha.xlsx", "sem-extensao"])
      await expect(lerArquivo(new File(["Rua Frei Caneca 569"], nome))).rejects.toThrow(recusa);
  });

  it("recusa .pdf e .docx que não são de verdade", async () => {
    await expect(lerArquivo(new File(["Rua Frei Caneca 569"], "falso.pdf"))).rejects.toThrow(/Só aceito PDF/);
    await expect(lerArquivo(new File(["Rua Frei Caneca 569"], "falso.docx"))).rejects.toThrow(/Não consegui ler o Word/);
  });
});
