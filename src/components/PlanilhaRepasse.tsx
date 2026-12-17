import { useState } from "react";
import type { Repasse } from "../nido/ler";
import { LIMITE_BYTES_PLANILHA } from "../planilha";
import { nomeDaQuinzena, preencherPlanilha } from "../planilhaRepasse";

/** Relatório da caixa marcada: anexa a planilha do proprietário e baixa com os valores conferidos. Só na tela. */
export function PlanilhaRepasse({ extratos }: { extratos: Repasse[] }) {
  const [nome, setNome] = useState(nomeDaQuinzena());
  const [avisos, setAvisos] = useState<string[]>([]);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const preencher = async (arquivo: File) => {
    setErro("");
    setAvisos([]);
    if (!/\.xlsx$/i.test(arquivo.name)) return setErro("Só aceito planilha do Excel (.xlsx).");
    if (arquivo.size > LIMITE_BYTES_PLANILHA) return setErro("Planilha grande demais (mais de 5 MB).");
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return setErro("Esse arquivo não é uma planilha do Excel (.xlsx).");
    setOcupado(true);
    try {
      const { arquivo: saida, avisos } = await preencherPlanilha(bytes, extratos, nome);
      setAvisos(avisos);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([saida as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      link.download = arquivo.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (e) {
      setErro(e instanceof Error && e.message !== "zip" ? e.message : "Não consegui ler a planilha. Confira se é o .xlsx do Excel.");
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="sem-banco nao-imprimir" aria-label="Planilha do proprietário">
      <strong>Planilha do proprietário</strong>
      <p className="caso__meta">
        Anexe a planilha (.xlsx): o app troca só os valores da última aba pelos {extratos.length} extrato(s) deste
        relatório, dá a ela o nome abaixo e baixa o arquivo. A formatação não muda e nada fica guardado.
      </p>
      <div className="acoes">
        <label>
          Nome da aba{" "}
          <input value={nome} maxLength={31} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label className="botao botao--secundario">
          {ocupado ? "Preenchendo…" : "Escolher planilha e baixar preenchida"}
          <input
            type="file"
            accept=".xlsx"
            hidden
            disabled={ocupado}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void preencher(f);
            }}
          />
        </label>
      </div>
      {erro && <p className="alerta">{erro}</p>}
      {avisos.length > 0 && (
        <ul className="seletor__lista">
          {avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
