/**
 * What the layout assistant is told of real sizes, built things, crowds and the stages, and the
 * words of a message that bring it (layout-op-groups.ts). The notes are an agent's too
 * (layout-agent-catalogue.ts), each at the operation it is about.
 */

export const LAYOUT_SIZE_NOTE =
  'heightM makes anything but a crowd that many metres tall, in proportion: a giant 100 m tall, a toy car 0.05. size {x, y, z} is for shapes alone, in metres: across, tall and along; an axis left out stays as it is.';

export const LAYOUT_STAGE_NOTE =
  'env.openGround (country, sea, desert, a wide street; 10 to 4000 m a side), env.room and env.corridor (up to 200 m) take widthM along x, depthM along z, a surface, and heightM indoors or a backdrop outdoors; what you leave out stays as it is.';

/** English, in small letters. Not "people", "bigger", "metres" or "bridge" by themselves: nearly every message has one of them, and needs none of this. Not "snow" either, which falls (layout-effects-words.ts). */
export const LAYOUT_MAKE_WORDS = [
  'crowd*', 'audience*', 'spectator*', 'onlooker*', 'fans', 'mob', 'army', 'armies', 'soldier*', 'troops', 'queue*', 'concert*', 'parade*', 'protest*', 'dozens', 'hundreds', 'thousands',
  'build', 'builds', 'built', 'made of', 'throne*', 'rocket*', 'spaceship*', 'spacecraft*', 'castle*', 'statue*', 'gate', 'gates', 'tower', 'towers', 'monument*', 'robot*', 'pyramid*', 'temple*', 'altar*', 'arch', 'arches',
  'giant*', 'gigantic', 'huge', 'enormous', 'colossal', 'titan*', 'tiny', 'miniature*', 'toy', 'toys', 'metres tall', 'meters tall', 'm tall', 'metres high', 'meters high', 'm high', 'metres wide', 'meters wide', 'm wide', 'metres long', 'meters long', 'm long',
  'open ground', 'desert*', 'dune*', 'ocean*', 'sea', 'at sea', 'lake*', 'mountain*', 'valley*', 'plains', 'horizon', 'skyline*', 'battlefield*', 'corridor*', 'hallway*', 'empty room', 'large room', 'big room',
] as const;

/* Spanish, Portuguese, French, German, Italian, Indonesian, Turkish and Hindi in Latin letters; then other scripts. */
export const LAYOUT_MAKE_ABROAD = [
  // Many people.
  'multitud', 'muchedumbre', 'público', 'espectador', 'ejército', 'soldado', 'multidão', 'plateia', 'exército', 'foule', 'spectateur', 'armée', 'soldat', 'menschenmenge', 'publikum', 'zuschauer', 'armee', 'folla', 'spettator', 'esercito', 'kerumunan', 'penonton', 'tentara', 'pasukan', 'kalabalık', 'seyirci', 'asker', 'bheed', 'fauj',
  'भीड़', 'दर्शक', 'सेना', 'सैनिक', 'ആൾക്കൂട്ട', 'ജനക്കൂട്ട', 'കാണികൾ', 'സൈന്യ', 'கூட்ட', 'பார்வையாளர்', 'படை', 'حشد', 'جمهور', 'جيش', 'جنود', 'толп', 'зрител', 'арми', 'солдат', '群衆', '観客', '軍隊', '兵士', '人混み', '人群', '观众', '觀眾', '军队', '士兵', '군중', '관객', '군대', '병사',
  // Things no stand-in is like.
  'constru', 'costruisc', 'bau(?:e|t|en)(?!\\p{L})', 'bangunlah', 'membangun', 'inşa', 'trono', 'trône', 'thron', 'taht(?:a|ı)', 'singgasana', 'cohete', 'foguete', 'fusée', 'rakete', 'razzo', 'roket', 'castillo', 'castelo', 'château', 'schloss', 'castello', 'istana', 'estatua', 'estátua', 'statua', 'patung', 'heykel', 'torre', 'menara',
  'सिंहासन', 'रॉकेट', 'महल', 'സിംഹാസന', 'റോക്കറ്റ്', 'சிம்மாசன', 'عرش', 'صاروخ', 'قلعة', 'تمثال', 'трон', 'ракет', 'замок', 'стату', 'башн', '王座', 'ロケット', '銅像', '火箭', '城堡', '雕像', '왕좌', '로켓', '동상',
  // Very large and very small.
  'gigante', 'gigant', 'enorme', 'énorme', 'géant', 'riesig', 'riese', 'winzig', 'minúscul', 'minuscul', 'raksasa', 'dev gibi', 'devasa', 'vishal', 'metros de al', 'mètres de haut', 'meter hoch', 'metri di alt',
  'विशाल', 'दानव', 'ഭീമ', 'ராட்சத', 'عملاق', 'ضخم', 'гигант', 'великан', 'огромн', 'крошечн', '巨大', '巨人', 'ミニチュア', '거대', '거인',
  // Wide places and long ones.
  'desiert', 'deserto', 'désert', 'wüste', 'gurun', 'çöl', 'registan', 'océan', 'ocean', 'ozean', 'lautan', 'di laut', 'okyanus', 'deniz', 'montañ', 'montanh', 'montagn', 'gebirge', 'pegunungan', 'gunung', 'dağ', 'pahad', 'pasillo', 'corredor', 'couloir', 'korridor', 'corridoio', 'koridor',
  'रेगिस्तान', 'समुद्र', 'पहाड़', 'മരുഭൂമി', 'കടല', 'പർവത', 'மணல்வெளி', 'கடல', 'மலை', 'صحراء', 'محيط', 'جبال', 'пустын', 'океан', 'море', 'горы', 'горах', 'коридор', '砂漠', '海上', '山脈', '雪山', '雪原', '廊下', '沙漠', '大海', '海洋', '山脉', '雪地', '走廊', '사막', '바다', '산맥', '눈밭', '복도',
] as const;
