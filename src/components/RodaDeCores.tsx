import type { KeyboardEvent, PointerEvent } from "react";

// Roda de cores: o ângulo é o matiz (vermelho no topo, sentido horário) e a distância do centro é a saturação
// (centro branco, borda com a cor pura).
const doisHex = (n: number) => Math.round(n).toString(16).padStart(2, "0");

/** Matiz (0–360) e saturação (0–1) da roda → "#rrggbb". */
export function corDaRoda(h: number, s: number): string {
  const l = 1 - s / 2; // borda: 50% de luz (cor pura); centro: branco
  const a = s * Math.min(l, 1 - l);
  const canal = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return `#${doisHex(canal(0))}${doisHex(canal(8))}${doisHex(canal(4))}`;
}

/** "#rrggbb" → posição na roda (matiz e saturação), para o marcador ficar onde está a cor. */
export function posicaoDaCor(hex: string): { h: number; s: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const l = (max + min) / 2;
  return { h: h * 60, s: Math.min(1, 2 * (1 - l)) * (d === 0 ? 0 : 1) };
}

export function RodaDeCores({ cor, aoMudar }: { cor: string; aoMudar: (cor: string) => void }) {
  const { h, s } = cor ? posicaoDaCor(cor) : { h: 0, s: 0 };
  const escolher = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const caixa = e.currentTarget.getBoundingClientRect();
    const raio = caixa.width / 2;
    const dx = e.clientX - caixa.left - raio;
    const dy = e.clientY - caixa.top - raio;
    aoMudar(corDaRoda((Math.atan2(dx, -dy) * 180) / Math.PI + 360, Math.min(1, Math.hypot(dx, dy) / raio)));
  };
  // Teclado: ← → mudam a cor, ↑ ↓ deixam mais forte ou mais clara.
  const teclar = (e: KeyboardEvent<HTMLDivElement>) => {
    const passo = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
    if (!passo) return;
    e.preventDefault();
    aoMudar(corDaRoda((h + passo[0] + 360) % 360, Math.max(0, Math.min(1, (cor ? s : 1) + passo[1]))));
  };
  const angulo = (h * Math.PI) / 180;
  return (
    <div
      className="roda"
      role="slider"
      tabIndex={0}
      aria-label="Roda de cores (setas mudam a cor)"
      aria-valuetext={cor || "sem cor"}
      aria-valuenow={Math.round(h)}
      aria-valuemin={0}
      aria-valuemax={360}
      onPointerDown={escolher}
      onPointerMove={escolher}
      onKeyDown={teclar}
    >
      {cor && <span className="roda__marca" style={{ left: `${50 + 50 * s * Math.sin(angulo)}%`, top: `${50 - 50 * s * Math.cos(angulo)}%`, background: cor }} />}
    </div>
  );
}
