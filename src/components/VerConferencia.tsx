import { useMemo, useState } from "react";
import { z } from "zod";
import { BaseConferencia, DecisoesConferencia } from "../../shared/contrato";
import { conferirSem, idRepasse, jaPagosAntes, type Conta, type Manual } from "../nido/conferir";
import { Resultado } from "./Resultado";

/** Arquivo baixado no Administrador (em andamento ou concluída): só os dados lidos e as decisões interessam. */
export const ArquivoConferencia = z.object({ base: BaseConferencia, decisoes: DecisoesConferencia });
export type ArquivoConferencia = z.infer<typeof ArquivoConferencia>;
/** Cópia de uma caixa dos represados: confere como a página Represados (proprietários e marcas da caixa). */
export type CaixaVista = { donos: string[]; somarCaucao: boolean; semAvisoBanco: boolean };

/**
 * Mostra uma conferência guardada como ela estava na tela de Repasses juntados (resultado e relatório). Dá para mexer
 * para conferir, mas nada é salvo: as decisões vivem só nesta tela.
 */
export function VerConferencia({ base, decisoes, caixa }: ArquivoConferencia & { caixa?: CaixaVista }) {
  const [removidos, setRemovidos] = useState(() => new Set(decisoes.removidos));
  const [liberados, setLiberados] = useState(() => new Set(decisoes.liberados));
  const [aceitos, setAceitos] = useState(() => new Set(decisoes.aceitos));
  const [escolhas, setEscolhas] = useState<Record<string, Conta>>(decisoes.escolhas);
  const [manuais, setManuais] = useState<Manual[]>(decisoes.manuais);
  const jaPagos = useMemo(() => jaPagosAntes(base.repasses, base.anteriores), [base]);
  const fora = useMemo(() => new Set([...removidos, ...jaPagos.map((j) => j.id).filter((id) => !liberados.has(id))]), [removidos, jaPagos, liberados]);
  const casos = useMemo(
    // Na caixa dos represados a outra metade de contrato partilhado é paga no dia: falta esperada, como lá.
    () => conferirSem(base.recibos, base.repasses, fora, new Set((caixa ? base.repasses : decisoes.separados).map((r) => r.contrato))),
    [base, fora, decisoes.separados, caixa],
  );
  const alternar = (set: (f: (s: Set<string>) => Set<string>) => void) => (id: string, sim: boolean) =>
    set((s) => {
      const n = new Set(s);
      if (sim) n.add(id);
      else n.delete(id);
      return n;
    });
  return (
    <Resultado
      casos={casos}
      modo="geral"
      represados={decisoes.separados}
      donos={caixa?.donos ?? []}
      somarCaucao={caixa?.somarCaucao}
      semAvisoBanco={caixa?.semAvisoBanco}
      extratos={base.repasses}
      removidos={removidos.size}
      excluidos={base.repasses.filter((r, i, a) => removidos.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) === i)}
      jaPagos={jaPagos.map((j) => ({ ...j, liberado: liberados.has(j.id) }))}
      aoLiberar={alternar(setLiberados)}
      aoRemoverRepasse={(id) => setRemovidos((s) => new Set(s).add(id))}
      aoRestaurar={() => setRemovidos(new Set())}
      aceitos={aceitos}
      aoAceitar={alternar(setAceitos)}
      escolhas={escolhas}
      aoEscolher={(chave, conta) => setEscolhas((e) => ({ ...e, [chave]: conta }))}
      manuais={manuais}
      aoMudarManuais={setManuais}
    />
  );
}
