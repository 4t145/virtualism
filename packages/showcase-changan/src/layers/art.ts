/*
 * Handcrafted portraits in the gongbi manner: pine-soot ink outlines over
 * mineral washes (azurite, malachite, cinnabar, ochre, gamboge) on warm silk.
 *
 * Presentation attributes only, no `<style>` blocks: the CAS ingest sanitizer
 * keeps fragment-local `url(#id)` paints, and attribute-only markup renders
 * identically wherever the image is decoded. Gradient ids are namespaced per
 * portrait so the three files never collide if a host inlines them together.
 */

const PEIZHAO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300" width="240" height="300">
  <defs>
    <radialGradient id="pz-silk" cx="50%" cy="38%" r="75%">
      <stop offset="0" stop-color="#f6efe2"/>
      <stop offset="0.7" stop-color="#ebe0cc"/>
      <stop offset="1" stop-color="#d9c8ab"/>
    </radialGradient>
    <linearGradient id="pz-armor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5d6a6e"/>
      <stop offset="1" stop-color="#2e3638"/>
    </linearGradient>
    <linearGradient id="pz-robe" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#b5382a"/>
      <stop offset="1" stop-color="#7e2219"/>
    </linearGradient>
  </defs>
  <rect width="240" height="300" fill="url(#pz-silk)"/>
  <path d="M0 232 C40 214 70 226 104 210 C140 194 182 214 240 196 L240 300 L0 300 Z" fill="#231c16" opacity="0.07"/>
  <circle cx="176" cy="70" r="34" fill="#9a6b28" opacity="0.12"/>
  <path d="M28 300 C30 252 58 224 92 214 L148 214 C182 224 210 252 212 300 Z" fill="url(#pz-robe)" stroke="#231c16" stroke-width="1.6"/>
  <path d="M40 262 C44 236 64 222 90 218 L96 246 C76 250 58 258 40 262 Z" fill="url(#pz-armor)" stroke="#231c16" stroke-width="1.4"/>
  <path d="M200 262 C196 236 176 222 150 218 L144 246 C164 250 182 258 200 262 Z" fill="url(#pz-armor)" stroke="#231c16" stroke-width="1.4"/>
  <path d="M48 250 L88 238 M52 258 L90 246 M192 250 L152 238 M188 258 L150 246" stroke="#9a6b28" stroke-width="1.2" opacity="0.8"/>
  <circle cx="120" cy="262" r="15" fill="#9a6b28" stroke="#231c16" stroke-width="1.4"/>
  <circle cx="120" cy="262" r="8" fill="none" stroke="#f4ede1" stroke-width="1.2" opacity="0.7"/>
  <path d="M100 214 L120 240 L140 214" fill="#f4ede1" stroke="#231c16" stroke-width="1.4"/>
  <path d="M108 196 L108 216 L132 216 L132 196 Z" fill="#e6c9a6" stroke="#231c16" stroke-width="1.2"/>
  <path d="M84 128 C84 92 100 74 120 74 C140 74 156 92 156 128 C156 164 140 196 120 198 C100 196 84 164 84 128 Z" fill="#ecd3b3" stroke="#231c16" stroke-width="1.6"/>
  <path d="M84 104 C86 74 102 58 120 58 C138 58 154 74 156 104 C146 94 132 90 120 90 C108 90 94 94 84 104 Z" fill="#231c16"/>
  <path d="M100 62 C104 46 136 46 140 62 C132 58 108 58 100 62 Z" fill="#231c16"/>
  <path d="M150 92 C170 92 188 104 198 124" stroke="#231c16" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M90 92 C70 92 52 104 42 124" stroke="#231c16" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M96 120 L112 116 M128 116 L144 120" stroke="#231c16" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M99 130 C104 127 110 127 114 130 M126 130 C130 127 136 127 141 130" stroke="#231c16" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M120 132 L117 156 L123 157" stroke="#231c16" stroke-width="1.3" fill="none" stroke-linecap="round"/>
  <path d="M106 168 C112 165 128 165 134 168" stroke="#231c16" stroke-width="1.4" fill="none"/>
  <path d="M110 174 C116 176 124 176 130 174" stroke="#8a3a2a" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  <path d="M102 164 C108 160 114 162 119 164 M121 164 C126 162 132 160 138 164" stroke="#231c16" stroke-width="1.2" fill="none"/>
  <path d="M138 176 C134 184 128 188 120 190" stroke="#231c16" stroke-width="0.8" opacity="0.4" fill="none"/>
  <rect x="18" y="18" width="34" height="34" rx="3" fill="#b5382a"/>
  <text x="35" y="44" font-family="'Songti SC','STSong','Noto Serif SC',serif" font-size="24" text-anchor="middle" fill="#f4ede1">裴</text>
</svg>`;

const ALOU_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300" width="240" height="300">
  <defs>
    <radialGradient id="al-silk" cx="50%" cy="38%" r="75%">
      <stop offset="0" stop-color="#f6efe2"/>
      <stop offset="0.7" stop-color="#ece1cd"/>
      <stop offset="1" stop-color="#dac9ac"/>
    </radialGradient>
    <linearGradient id="al-robe" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3f7d66"/>
      <stop offset="1" stop-color="#22503f"/>
    </linearGradient>
    <linearGradient id="al-turban" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fbf6ec"/>
      <stop offset="1" stop-color="#dcd1bc"/>
    </linearGradient>
  </defs>
  <rect width="240" height="300" fill="url(#al-silk)"/>
  <path d="M0 240 C48 222 88 236 128 220 C168 204 200 222 240 212 L240 300 L0 300 Z" fill="#231c16" opacity="0.07"/>
  <path d="M182 46 C190 40 202 44 202 54 C202 64 190 68 182 62 C188 60 192 56 190 52 C188 48 184 48 182 46 Z" fill="#9a6b28" opacity="0.35"/>
  <path d="M24 300 C26 250 56 222 92 212 L148 212 C184 222 214 250 216 300 Z" fill="url(#al-robe)" stroke="#231c16" stroke-width="1.6"/>
  <path d="M92 212 C100 236 110 252 120 300 M148 212 C140 236 130 252 120 300" stroke="#c9a23a" stroke-width="5" fill="none" opacity="0.9"/>
  <path d="M92 212 C100 236 110 252 120 300 M148 212 C140 236 130 252 120 300" stroke="#231c16" stroke-width="1" fill="none"/>
  <circle cx="106" cy="246" r="2.4" fill="#c9a23a"/>
  <circle cx="134" cy="246" r="2.4" fill="#c9a23a"/>
  <circle cx="112" cy="270" r="2.4" fill="#c9a23a"/>
  <circle cx="128" cy="270" r="2.4" fill="#c9a23a"/>
  <path d="M84 126 C84 92 100 76 120 76 C140 76 156 92 156 126 C156 160 140 190 120 192 C100 190 84 160 84 126 Z" fill="#dcb48c" stroke="#231c16" stroke-width="1.6"/>
  <path d="M86 140 C88 172 102 206 120 212 C138 206 152 172 154 140 C148 156 138 162 130 160 C126 166 114 166 110 160 C102 162 92 156 86 140 Z" fill="#3b2a1e" stroke="#231c16" stroke-width="1.2"/>
  <path d="M96 172 C104 186 112 196 120 200 M144 172 C136 186 128 196 120 200 M106 180 L110 196 M134 180 L130 196" stroke="#6b4e36" stroke-width="1" fill="none" opacity="0.8"/>
  <path d="M76 104 C70 72 92 46 120 44 C148 46 170 72 164 104 C156 96 140 92 120 92 C100 92 84 96 76 104 Z" fill="url(#al-turban)" stroke="#231c16" stroke-width="1.6"/>
  <path d="M80 92 C96 76 144 76 160 92 M78 80 C100 62 140 62 162 80 M88 66 C104 54 136 54 152 66" stroke="#9e937e" stroke-width="1.2" fill="none"/>
  <path d="M120 58 L128 70 L120 82 L112 70 Z" fill="#b5382a" stroke="#9a6b28" stroke-width="1.6"/>
  <circle cx="120" cy="70" r="2.6" fill="#f4ede1"/>
  <path d="M96 118 C102 112 110 112 114 116 M126 116 C130 112 138 112 144 118" stroke="#231c16" stroke-width="3" fill="none" stroke-linecap="round"/>
  <path d="M100 128 C104 125 109 125 112 128 M128 128 C131 125 136 125 140 128" stroke="#231c16" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M100 136 C104 138 108 138 111 136 M129 136 C132 138 136 138 140 136" stroke="#231c16" stroke-width="0.8" opacity="0.5" fill="none"/>
  <path d="M120 128 C118 140 114 150 113 154 C117 158 123 158 127 154" stroke="#231c16" stroke-width="1.4" fill="none" stroke-linecap="round"/>
  <path d="M110 166 C116 170 124 170 130 166" stroke="#8a3a2a" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  <path d="M78 122 C76 128 78 136 84 138" stroke="#231c16" stroke-width="1.2" fill="#dcb48c"/>
  <circle cx="80" cy="140" r="3" fill="#c9a23a" stroke="#231c16" stroke-width="0.8"/>
  <rect x="18" y="18" width="34" height="34" rx="3" fill="#b5382a"/>
  <text x="35" y="44" font-family="'Songti SC','STSong','Noto Serif SC',serif" font-size="24" text-anchor="middle" fill="#f4ede1">阿</text>
</svg>`;

const XIEYUN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300" width="240" height="300">
  <defs>
    <radialGradient id="xy-silk" cx="50%" cy="38%" r="75%">
      <stop offset="0" stop-color="#f7f0e4"/>
      <stop offset="0.7" stop-color="#eee2cf"/>
      <stop offset="1" stop-color="#dccaae"/>
    </radialGradient>
    <linearGradient id="xy-robe" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#c46a5c"/>
      <stop offset="1" stop-color="#8e3a30"/>
    </linearGradient>
    <linearGradient id="xy-sash" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#3d6e8f"/>
      <stop offset="1" stop-color="#2f6b66"/>
    </linearGradient>
    <linearGradient id="xy-pipa" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7a4a2a"/>
      <stop offset="1" stop-color="#4a2a16"/>
    </linearGradient>
  </defs>
  <rect width="240" height="300" fill="url(#xy-silk)"/>
  <path d="M0 236 C44 222 84 232 124 218 C164 204 204 220 240 210 L240 300 L0 300 Z" fill="#231c16" opacity="0.06"/>
  <path d="M168 300 L214 120" stroke="url(#xy-pipa)" stroke-width="12" stroke-linecap="round"/>
  <path d="M210 124 L230 102 L222 96 L204 118 Z" fill="#4a2a16" stroke="#231c16" stroke-width="1.2"/>
  <path d="M206 108 L196 104 M214 100 L204 94 M220 116 L230 114 M226 106 L236 102" stroke="#231c16" stroke-width="3" stroke-linecap="round"/>
  <path d="M170 292 L212 128 M174 293 L215 130" stroke="#efe4cf" stroke-width="0.7" opacity="0.8"/>
  <path d="M30 300 C34 254 60 226 94 216 L146 216 C180 226 206 254 210 300 Z" fill="url(#xy-robe)" stroke="#231c16" stroke-width="1.6"/>
  <path d="M94 216 C104 240 112 256 120 266 C128 256 136 240 146 216" fill="#f4ede1" stroke="#231c16" stroke-width="1.4"/>
  <path d="M60 270 C90 258 150 258 180 270 L178 284 C150 274 90 274 62 284 Z" fill="url(#xy-sash)" stroke="#231c16" stroke-width="1.2"/>
  <path d="M40 236 C70 220 92 230 104 248 M200 236 C170 220 148 230 136 248" stroke="#9a6b28" stroke-width="1" fill="none" opacity="0.7"/>
  <path d="M110 196 L110 218 L130 218 L130 196 Z" fill="#f2e1cb" stroke="#231c16" stroke-width="1.2"/>
  <path d="M88 130 C88 98 102 82 120 82 C138 82 152 98 152 130 C152 162 138 192 120 194 C102 192 88 162 88 130 Z" fill="#f4e4cf" stroke="#231c16" stroke-width="1.6"/>
  <path d="M86 128 C80 94 96 70 120 68 C144 70 160 94 154 128 C150 106 138 94 120 94 C102 94 90 106 86 128 Z" fill="#231c16"/>
  <path d="M96 72 C88 44 106 22 122 22 C140 22 154 42 146 70 C138 60 106 60 96 72 Z" fill="#231c16"/>
  <path d="M120 30 C112 36 112 52 120 58" stroke="#4a4038" stroke-width="1.2" fill="none" opacity="0.6"/>
  <path d="M142 48 L182 30" stroke="#c9a23a" stroke-width="2.4" stroke-linecap="round"/>
  <circle cx="184" cy="29" r="4" fill="#c9a23a" stroke="#231c16" stroke-width="0.8"/>
  <path d="M176 34 L174 50 M182 34 L182 54 M188 32 L190 48" stroke="#c9a23a" stroke-width="1"/>
  <circle cx="174" cy="52" r="2.2" fill="#b5382a"/>
  <circle cx="182" cy="56" r="2.2" fill="#2f6b66"/>
  <circle cx="190" cy="50" r="2.2" fill="#b5382a"/>
  <circle cx="102" cy="58" r="7" fill="#b5382a" stroke="#231c16" stroke-width="0.8"/>
  <circle cx="102" cy="58" r="2.6" fill="#c9a23a"/>
  <path d="M120 104 L116 110 L120 116 L124 110 Z" fill="#b5382a"/>
  <path d="M100 124 C106 120 112 120 116 122 M124 122 C128 120 134 120 140 124" stroke="#231c16" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M101 134 C105 131 110 131 113 134 M127 134 C130 131 135 131 139 134" stroke="#231c16" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  <path d="M120 136 L118 156 L122 157" stroke="#231c16" stroke-width="1" fill="none" stroke-linecap="round" opacity="0.8"/>
  <path d="M113 170 C117 167 123 167 127 170 C123 174 117 174 113 170 Z" fill="#b5382a" stroke="#7e2219" stroke-width="0.8"/>
  <ellipse cx="100" cy="152" rx="8" ry="5" fill="#e3a593" opacity="0.35"/>
  <ellipse cx="140" cy="152" rx="8" ry="5" fill="#e3a593" opacity="0.35"/>
  <rect x="18" y="18" width="34" height="34" rx="3" fill="#b5382a"/>
  <text x="35" y="44" font-family="'Songti SC','STSong','Noto Serif SC',serif" font-size="24" text-anchor="middle" fill="#f4ede1">谢</text>
</svg>`;

export interface PortraitSource {
  readonly label: string;
  readonly svg: string;
}

/** Keyed by cast actor id; `label` becomes the media library filename. */
export const SHOWCASE_PORTRAITS = {
  peizhao: { label: 'changan-peizhao.svg', svg: PEIZHAO_SVG },
  alou: { label: 'changan-alou.svg', svg: ALOU_SVG },
  xieyun: { label: 'changan-xieyun.svg', svg: XIEYUN_SVG },
} as const satisfies Readonly<Record<string, PortraitSource>>;

export type PortraitKey = keyof typeof SHOWCASE_PORTRAITS;
