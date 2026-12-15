// Ilustraciones del menú público, dibujadas en SVG a partir del nombre del producto (no hay fotos cargadas).
// shortcut: se elige por palabras del nombre; un producto nuevo con otro nombre cae en el dibujo de su categoría.
// Cuando haya fotos reales por producto, reemplazar <MenuArt> por la foto.

// Color por sabor: la primera palabra que coincida gana, por eso los sabores compuestos van antes.
const FLAVORS: [RegExp, string][] = [
  [/mango biche/i, '#8cc63f'], [/corozo/i, '#9b1b30'], [/frutos rojos|fresa/i, '#e0304a'], [/sand[ií]a/i, '#f0506e'],
  [/maracuy/i, '#f6c026'], [/mango/i, '#ffa62b'], [/naranja|tropical/i, '#ff8a1f'], [/mora|uva/i, '#7b2d8e'],
  [/lim[oó]n|manzana/i, '#7ccf3d'], [/lila/i, '#b48ae6'], [/negro/i, '#5a3a22'], [/amarillo/i, '#ffd23f'],
  [/blanco/i, '#e9e2cf'], [/colombiana|pepsi|cola/i, '#6b3a1e'], [/canada/i, '#c9d86a'], [/red bull/i, '#2b5fb4'],
  [/agua|bretaña/i, '#57b8e6'], [/cookies/i, '#efe3cf'], [/vainilla|crema/i, '#f7e7b0'],
  [/espresso|americano/i, '#4a2a17'], [/latte|capuchino/i, '#b27a4a'], [/crispeta/i, '#f3c969'], [/chips/i, '#5b3420'],
]
export const flavorColor = (name: string) => FLAVORS.find(([re]) => re.test(name))?.[1] ?? '#ffb547'

export function MenuArt({ name }: { name: string }) {
  const c = flavorColor(name)
  const n = name.toLowerCase()
  const art =
    /granizado/.test(n) ? <Granizado c={c} /> :
    /espresso|americano|latte|capuchino|café/.test(n) ? <Cup c={c} big={!/espresso/.test(n)} foam={/latte|capuchino/.test(n)} /> :
    /crispeta/.test(n) ? <Popcorn /> :
    /paleta/.test(n) ? <Popsicle c={/agua/.test(n) ? '#ff5f7e' : c} /> :
    /helado/.test(n) ? <IceCream c={c} scoops={/2 bolas|combinado/.test(n) ? 2 : 1} dots={/cookies/.test(n)} mixed={/combinado/.test(n)} /> :
    /topping|chips/.test(n) ? <Chips c={/blanco/.test(n) ? '#f3ead8' : c} /> :
    /red bull/.test(n) ? <Can c={c} /> :
    <Bottle c={c} glass={/vidrio|bretaña|soda/.test(n)} water={/agua|bretaña/.test(n)} />
  return <svg viewBox="0 0 120 140" role="img" aria-label={name} className="menu-art">{art}</svg>
}

const Shine = ({ x, y, h }: { x: number; y: number; h: number }) => <rect x={x} y={y} width="5" height={h} rx="2.5" fill="#fff" opacity=".35" />

function Bottle({ c, glass, water }: { c: string; glass: boolean; water: boolean }) {
  return <g>
    <ellipse cx="60" cy="131" rx="26" ry="5" fill="#000" opacity=".25" />
    <rect x="53" y="10" width="14" height="9" rx="2" fill={water ? '#1f6fb5' : '#e8e2d4'} />
    <path d="M54 19h12v14c0 6 16 10 16 26v62a8 8 0 0 1-8 8H46a8 8 0 0 1-8-8V59c0-16 16-20 16-26z"
      fill={glass ? '#2f5d3a' : c} opacity={glass ? 0.85 : water ? 0.55 : 0.95} />
    {glass && <path d="M42 70h36v40H42z" fill={c} opacity=".9" />}
    <rect x="38" y="72" width="44" height="30" fill="#fff" opacity=".9" />
    <rect x="44" y="80" width="32" height="5" rx="2" fill={c} />
    <rect x="48" y="89" width="24" height="4" rx="2" fill="#1c1b18" opacity=".5" />
    <Shine x={45} y={40} h={26} />
  </g>
}

function Can({ c }: { c: string }) {
  return <g>
    <ellipse cx="60" cy="129" rx="24" ry="5" fill="#000" opacity=".25" />
    <rect x="38" y="24" width="44" height="102" rx="7" fill="#c9cdd3" />
    <rect x="38" y="40" width="44" height="70" fill={c} />
    <path d="M64 50l-14 26h10l-6 24 16-30H60z" fill="#ffd23f" />
    <ellipse cx="60" cy="25" rx="22" ry="4" fill="#e7e9ec" />
    <Shine x={44} y={30} h={90} />
  </g>
}

function Granizado({ c }: { c: string }) {
  return <g>
    <ellipse cx="60" cy="131" rx="28" ry="5" fill="#000" opacity=".25" />
    <rect x="66" y="2" width="6" height="50" rx="3" fill="#c99a5b" transform="rotate(12 69 27)" />
    <path d="M30 46h60l-8 80H38z" fill="#fff" opacity=".25" />
    <path d="M33 60h54l-6 64H39z" fill={c} />
    {[42, 52, 62, 72, 47, 58, 69].map((x, i) => <rect key={i} x={x} y={66 + (i % 3) * 16} width="7" height="7" rx="1.5" fill="#fff" opacity=".45" transform={`rotate(${i * 17} ${x + 3} ${70 + (i % 3) * 16})`} />)}
    <path d="M26 46c0-16 15-24 34-24s34 8 34 24z" fill="#fff" opacity=".55" />
    <rect x="26" y="44" width="68" height="5" rx="2.5" fill="#fff" opacity=".8" />
    <Shine x={37} y={62} h={50} />
  </g>
}

function Cup({ c, big, foam }: { c: string; big: boolean; foam: boolean }) {
  const w = big ? 52 : 40, x = 60 - w / 2, top = big ? 58 : 70
  return <g>
    {[0, 1, 2].map((i) => <path key={i} className="steam" d={`M${50 + i * 10} ${top - 8}c-6-8 6-12 0-22s6-12 0-20`} stroke="#fff" strokeWidth="3" fill="none" opacity=".5" strokeLinecap="round" style={{ animationDelay: `${i * 0.6}s` }} />)}
    <ellipse cx="60" cy="124" rx="40" ry="8" fill="#f2efe8" />
    <path d={`M${x} ${top}h${w}l-4 52a8 8 0 0 1-8 7H${x + 12}a8 8 0 0 1-8-7z`} fill="#fbfaf7" />
    <path d={`M${x + w} ${top + 12}c16 0 16 26 -2 26`} stroke="#fbfaf7" strokeWidth="6" fill="none" />
    <ellipse cx="60" cy={top} rx={w / 2} ry="5" fill={c} />
    {foam && <path d={`M52 ${top}c4-4 12-4 16 0c-4 3-12 3-16 0z`} fill="#fff" opacity=".85" />}
  </g>
}

function Popcorn() {
  const k = [[42, 30], [55, 22], [68, 28], [80, 36], [36, 42], [50, 36], [63, 40], [76, 46], [46, 50], [60, 30]]
  return <g>
    <ellipse cx="60" cy="131" rx="30" ry="5" fill="#000" opacity=".25" />
    {k.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="9" fill="#fff8e6" /><circle cx={x + 4} cy={y - 3} r="5" fill="#f3c969" /></g>)}
    <path d="M30 52h60l-8 74H38z" fill="#fff" />
    {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M${34 + i * 12} 52h6l-2 74h-5z`} fill="#d7263d" />)}
    <rect x="44" y="76" width="32" height="20" rx="4" fill="#1c1b18" />
    <text x="60" y="90" textAnchor="middle" fontSize="11" fontWeight="800" fill="#ffb547" fontFamily="Impact, sans-serif">MC</text>
  </g>
}

function Popsicle({ c }: { c: string }) {
  return <g>
    <rect x="55" y="96" width="10" height="36" rx="4" fill="#d9b27c" />
    <path d="M36 34a24 24 0 0 1 48 0v60a6 6 0 0 1-6 6H42a6 6 0 0 1-6-6z" fill={c} />
    <path d="M36 34a24 24 0 0 1 48 0v14c-8 6-16-4-24 2s-16-4-24 2z" fill="#fff" opacity=".35" />
    <circle cx="80" cy="30" r="8" style={{ fill: "var(--card-bg, #171614)" }} />
    <Shine x={44} y={30} h={50} />
  </g>
}

/** mixed: la primera bola es de vainilla, sin puntos. */
function IceCream({ c, scoops, dots, mixed }: { c: string; scoops: number; dots: boolean; mixed: boolean }) {
  const balls = scoops === 2 ? [[48, 62], [72, 62]] : [[60, 58]]
  return <g>
    <ellipse cx="60" cy="131" rx="28" ry="5" fill="#000" opacity=".25" />
    {balls.map(([x, y], i) => <g key={i}>
      <circle cx={x} cy={y} r="22" fill={mixed && i === 0 ? flavorColor('vainilla') : c} />
      <path d={`M${x - 22} ${y + 4}c6 8 12 0 18 6s10-4 14 2 8-2 12-6`} fill={mixed && i === 0 ? flavorColor('vainilla') : c} />
      {dots && !(mixed && i === 0) && [[-8, -6], [6, -10], [10, 4], [-4, 8], [-12, 2]].map(([dx, dy], j) => <circle key={j} cx={x + dx} cy={y + dy} r="2.6" fill="#3b2416" />)}
      <circle cx={x - 8} cy={y - 9} r="5" fill="#fff" opacity=".5" />
    </g>)}
    <path d="M30 78h60l-8 48H38z" fill="#fff" />
    <path d="M30 78h60l-2 10H32z" fill="#ffb547" />
  </g>
}

function Chips({ c }: { c: string }) {
  const pile = [[40, 112], [52, 108], [64, 110], [76, 112], [46, 98], [58, 96], [70, 98], [52, 86], [64, 86], [58, 76]]
  return <g>
    <ellipse cx="60" cy="122" rx="38" ry="8" fill="#000" opacity=".25" />
    {pile.map(([x, y], i) => <path key={i} d={`M${x} ${y - 10}c4 6 8 9 8 12a8 4 0 0 1-16 0c0-3 4-6 8-12z`} fill={c} stroke="#000" strokeOpacity=".15" />)}
  </g>
}
