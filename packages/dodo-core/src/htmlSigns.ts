/** The letters and signs HTML writes by name ("&bull;") or by number ("&#8226;"), which books use in their own details. */

/** Each name with its sign behind it: the HTML 4 names that `MARKS` and `UNSEEN` do not make. */
const SIGNS = new Map(
  `
    quot" apos' amp& lt< gt> iexcl¡ cent¢ pound£ curren¤ yen¥ brvbar¦ sect§ uml¨ copy© ordfª laquo« not¬ reg® macr¯ deg° plusmn± sup2² sup3³ acute´ microµ para¶
    middot· cedil¸ sup1¹ ordmº raquo» frac14¼ frac12½ frac34¾ iquest¿ AEligÆ ETHÐ times× OslashØ THORNÞ szligß aeligæ ethð divide÷ oslashø thornþ OEligŒ
    oeligœ fnofƒ circˆ tilde˜ AlphaΑ BetaΒ GammaΓ DeltaΔ EpsilonΕ ZetaΖ EtaΗ ThetaΘ IotaΙ KappaΚ LambdaΛ MuΜ NuΝ XiΞ OmicronΟ PiΠ RhoΡ SigmaΣ TauΤ
    UpsilonΥ PhiΦ ChiΧ PsiΨ OmegaΩ alphaα betaβ gammaγ deltaδ epsilonε zetaζ etaη thetaθ iotaι kappaκ lambdaλ muμ nuν xiξ omicronο piπ rhoρ sigmafς sigmaσ
    tauτ upsilonυ phiφ chiχ psiψ omegaω thetasymϑ upsihϒ pivϖ ndash– mdash— lsquo‘ rsquo’ sbquo‚ ldquo“ rdquo” bdquo„ dagger† Dagger‡ bull• hellip…
    permil‰ prime′ Prime″ lsaquo‹ rsaquo› oline‾ frasl⁄ euro€ imageℑ weierp℘ realℜ trade™ alefsymℵ larr← uarr↑ rarr→ darr↓ harr↔ crarr↵ lArr⇐ uArr⇑ rArr⇒
    dArr⇓ hArr⇔ forall∀ part∂ exist∃ empty∅ nabla∇ isin∈ notin∉ ni∋ prod∏ sum∑ minus− lowast∗ radic√ prop∝ infin∞ ang∠ and∧ or∨ cap∩ cup∪ int∫ there4∴
    sim∼ cong≅ asymp≈ ne≠ equiv≡ le≤ ge≥ sub⊂ sup⊃ nsub⊄ sube⊆ supe⊇ oplus⊕ otimes⊗ perp⊥ sdot⋅ lceil⌈ rceil⌉ lfloor⌊ rfloor⌋ lang〈 rang〉 loz◊ spades♠
    clubs♣ hearts♥ diams♦
  `
    .trim()
    .split(/\s+/)
    .map((pair): [string, string] => [pair.slice(0, -1), pair.slice(-1)])
);
/** Signs an editor would not show. */
const UNSEEN: Readonly<Record<string, string>> = {
  nbsp: "\u00a0", shy: "\u00ad", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f",
};
/** What a name such as "eacute" puts on its first letter. */
const MARKS: Readonly<Record<string, string>> = {
  acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327", ring: "\u030a", caron: "\u030c",
};
const MARKED = new RegExp(`^([a-z])(${Object.keys(MARKS).join("|")})$`, "i");

const signOf = (name: string): string | undefined => {
  const sign = SIGNS.get(name) ?? (Object.hasOwn(UNSEEN, name) ? UNSEEN[name] : undefined);
  const marked = sign ? null : MARKED.exec(name);
  return marked ? `${marked[1]}${MARKS[marked[2]!.toLowerCase()]}`.normalize("NFC") : sign;
};

const characterAt = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined);

/** `text` with those signs in place, each read once: "&amp;lt;" is "&lt;". An unknown name stays as written. */
export const withHtmlSigns = (text: string): string =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z][a-z\d]{1,8}));/gi, (written, hex: string | undefined, decimal: string | undefined, name: string) =>
    (hex ? characterAt(Number.parseInt(hex, 16)) : decimal ? characterAt(Number(decimal)) : signOf(name)) ?? written
  );
