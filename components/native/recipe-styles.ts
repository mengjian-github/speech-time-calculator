// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#F7F3EA;--surface:#FFFFFF;--surface-alt:#EDE8DA;--text:#14273D;--muted:#4A5C70;--accent:#E4573D;--accent-deep:#C9422C;--stage:#17324D;--stage-ink:#F4F1E8;--line:#D8CFBC;--error:#B02A1A;--radius:9px;--focus-ring:3px solid #E4573D}html{background:var(--background);color:var(--text);font-family:'Golos Text','Segoe UI',Arial,sans-serif;line-height:1.55}h1,h2,h3{font-weight:700;letter-spacing:-0.01em;line-height:1.2}a{color:var(--secondary)}::selection{background:var(--accent);color:#FFFFFF}button,input,select,textarea{font:inherit;color:inherit}.ss-primary{background:var(--stage);color:#FFFFFF}::focus-visible{outline:var(--focus-ring);outline-offset:2px}@media (prefers-reduced-motion:reduce){*{animation-duration:0.01ms!important;transition-duration:0.01ms!important}}";
