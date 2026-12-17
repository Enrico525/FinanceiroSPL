import { useState } from "react";
import type { Repasse } from "../nido/ler";
import { LIMITE_BYTES_PLANILHA } from "../planilha";
import { abasDaPlanilha, nomeDaQuinzena, preencherPlanilha } from "../planilhaRepasse";

/**
 * Relatório da caixa marcada: anexa a planilha do proprietário, escolhe a aba e baixa com os valores conferidos.
 * Depois de baixar, a tela segue com a planilha já preenchida (a lista de abas mostra o nome novo). Só na tela.
 */
export function PlanilhaRepasse({ extratos }: { extratos: Repasse[] }) {
  const [planilha, setPlanilha] = useState<{ nome: string; bytes: Uint8Array; abas: string[] } | null>(null);
  const [aba, setAba] = useState("");
  const [nome, setNome] = useState(nomeDaQuinzena());
  const [avisos, setAvisos] = useState<string[]>([]);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const anexar = async (arquivo: File) => {
    setErro("");
    setAvisos([]);
    if (!/\.xlsx$/i.test(arquivo.name)) return setErro("Só aceito planilha do Excel (.xlsx).");
    if (arquivo.size > LIMITE_BYTES_PLANILHA) return setErro("Planilha grande demais (mais de 5 MB).");
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    try {
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("zip");
      const abas = await abasDaPlanilha(bytes);
      if (!abas.length) throw new Error("zip");
      setPlanilha({ nome: arquivo.name, bytes, abas });
      setAba(abas.at(-1)!);
    } catch {
      setPlanilha(null);
      setErro("Não consegui ler a planilha. Confira se é o .xlsx do Excel.");
    }
  };

  const baixar = async () => {
    if (!planilha) return;
    setErro("");
    setAvisos([]);
    setOcupado(true);
    try {
      const { arquivo, avisos } = await preencherPlanilha(planilha.bytes, extratos, nome, aba);
      setAvisos(avisos);
      // A aba já tem o nome novo: a lista e a escolha acompanham.
      setPlanilha({ ...planilha, bytes: arquivo, abas: await abasDaPlanilha(arquivo) });
      setAba(nome.trim());
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([arquivo as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      link.download = planilha.nome;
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
        Anexe a planilha (.xlsx), escolha a aba e o nome do mês: o app troca só os valores dessa aba pelos{" "}
        {extratos.length} extrato(s) deste relatório e baixa o arquivo. A formatação não muda e nada fica guardado.
      </p>
      <div className="acoes">
        <label className="botao botao--secundario">
          {planilha ? `Planilha: ${planilha.nome} (trocar)` : "Escolher planilha"}
          <input
            type="file"
            accept=".xlsx"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void anexar(f);
            }}
          />
        </label>
        {planilha && (
          <>
            <label>
              Aba{" "}
              <select value={aba} onChange={(e) => setAba(e.target.value)}>
                {planilha.abas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Novo nome da aba{" "}
              <input value={nome} maxLength={31} onChange={(e) => setNome(e.target.value)} />
            </label>
            <button type="button" className="botao botao--secundario" disabled={ocupado} onClick={() => void baixar()}>
              {ocupado ? "Preenchendo…" : "Baixar preenchida"}
            </button>
          </>
        )}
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
