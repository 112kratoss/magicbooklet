/**
 * The words a creator asks for effects with, and for somebody who comes or goes: what brings the
 * notes on `set_effect` and `set_presence` to a message of the assistant (layout-op-groups.ts).
 */

/** English, in small letters; a star begins longer words too. */
export const EFFECT_WORDS: readonly string[] = [
  'effect', 'effects', 'vfx', 'fire', 'fires', 'fiery', 'fireball*', 'campfire*', 'bonfire*', 'wildfire*', 'flame*', 'flaming', 'burn*', 'blaz*', 'smok*', 'steam', 'steams', 'steaming', 'steamy', 'explode*', 'exploding', 'explosion*', 'blast*', 'bomb*', 'grenade*', 'blow up', 'blows up', 'blowing up',
  'rain*', 'drizzl*', 'snow*', 'blizzard*', 'fog*', 'mist', 'misty', 'storm*', 'thunder*', 'lightning', 'weather', 'dust', 'dusty', 'beam', 'beams', 'laser*', 'energy', 'aura*', 'glow*', 'trail', 'trails', 'spark', 'sparks', 'sparking',
  'gun', 'guns', 'gunfire', 'gunshot*', 'bullet*', 'shoots', 'muzzle', 'projectile*', 'missile*', 'rocket*', 'shockwave*', 'shock wave*', 'impact*', 'magic', 'spell', 'spells',
  'appear*', 'disappear*', 'vanish*', 'fades in', 'fades out', 'fade in', 'fade out', 'fading in', 'fading out', 'teleport*', 'materiali*', 'out of nowhere', 'thin air',
];

/**
 * The same in the commonest other languages, each the beginning of a pattern. They are looked for
 * in English messages too, so a common word that begins alike is shut out: "asap" is smoke in
 * Indonesian, "appare" would take apparel, and "éclair" the French for lighting.
 */
export const EFFECT_WORDS_ABROAD: readonly string[] = [
  // Spanish, Portuguese
  'humo', 'fuego', 'hoguera', 'fogata', 'incend', 'explos', 'explot', 'explod', 'estall', 'lluvia', 'llueve', 'llover', 'nieve', 'nieva', 'niebla', 'neblina', 'relámpago', 'rayos?(?!\\p{L})', 'tormentas?(?!\\p{L})', 'polvo', 'dispar(?:o|a(?!t|g))', 'balas?(?!\\p{L})', 'desaparec', 'aparec', 'desvanec',
  'fumaça', 'fumo', 'fogo', 'fogueira', 'chuva', 'chove', 'neve(?!r|n)', 'nevando', 'névoa', 'raios?(?!\\p{L})', 'relâmpago', 'tempestade', 'poeira', 'tiros?(?!\\p{L})',
  // French
  'fumée', 'feu(?!il|d)', 'flamme', 'pluie', 'pleut', 'pleuvoir', 'neige', 'brouillard', 'brume', 'éclairs?(?!\\p{L})', 'foudre', 'orage', 'poussière', 'dispara[iî](?!t)', 'dispara[iî]t', 'appara[iî]',
  // German
  'rauch', 'feuer', 'lagerfeuer', 'brenn(?!an)', 'regen(?!er)', 'regnet', 'schnee', 'schnei', 'nebel', 'blitz', 'gewitter', 'sturm', 'staub', 'schuss', 'schieß', 'strahl', 'verschwind', 'erschein', 'taucht',
  // Italian
  'fuoco', 'fiamm', 'esplo', 'pioggia', 'piove', 'nevic', 'nebbia', 'fulmin', 'lampo', 'tempesta(?!d)', 'polvere', 'spara(?!\\p{L}*s)', 'raggio', 'sparisc', 'scompar', 'appare(?!n|l|c)', 'apparir',
  // Indonesian
  'berasap', 'asapnya', 'asap (?:dari|keluar|di|tebal|hitam|putih)', 'api(?!\\p{L})', 'ledak', 'meledak', 'hujan', 'salju', 'kabut', 'petir', 'kilat', 'badai', 'debu(?!t)', 'tembak', 'menembak', 'menghilang', 'lenyap', 'muncul',
  // Turkish
  'duman', 'ateş', 'alev', 'yangın', 'patla', 'yağmur', 'kar yağ', 'kar(?!\\p{L})', 'sis(?!\\p{L})', 'şimşek', 'yıldırım', 'fırtına', 'toz(?!\\p{L})', 'lazer', 'kaybol', 'belir(?:ir|iyor|sin)',
  // Hindi in Latin letters
  'dhua', 'aag(?!\\p{L})', 'baarish', 'barish', 'barf', 'kohra', 'dhamaka', 'visfot', 'bijli', 'dhool', 'goli(?!\\p{L})', 'gayab',
  // Other scripts
  'धुआ', 'आग(?![\\p{L}\\p{M}])', 'बारिश', 'बर्फ', 'कोहरा', 'धमाक', 'विस्फोट', 'बिजली', 'धूल', 'गोली', 'गायब', 'प्रकट',
  'പുക', 'തീ(?![\\p{L}\\p{M}])', 'മഴ', 'മഞ്ഞ്', 'സ്ഫോടന', 'പൊട്ടിത്തെറ', 'മിന്നൽ', 'പ്രത്യക്ഷ',
  'புகை(?!ப்பட)', 'நெருப்பு', 'மழை', 'பனி', 'வெடி', 'மின்னல்',
  'دخان', '(?<!\\p{L})(?:ال)?نار(?!\\p{L})', 'حريق', 'انفجار', 'ينفجر', 'مطر', 'ثلج', 'ضباب', 'عاصفة', 'غبار', 'يختفي', 'تختفي', 'يظهر', 'تظهر',
  'дым', 'огонь', 'огн', 'пламя', 'горит', 'взрыв', 'взорв', 'дожд', 'снег', 'туман', 'молни', 'гроз', 'пыль', 'выстрел', 'стреля', 'лазер', 'луч(?!ш)', 'исчез', 'появля', 'появи',
  '煙', '烟', '炎', '火(?!曜|车|車|锅|鍋)', '爆', '雨', '雪', '霧', '雾', '雷', '稲妻', '闪电', '閃電', '埃', '灰尘', '灰塵', 'ビーム', '光線', '激光', 'オーラ', '消え', '消失', '現れ', '出现', '出現',
  '연기(?!자|하|력)', '불(?:이|을|길|꽃)', '폭발', '비가', '비를', '눈이 (?:내|오)', '안개', '번개', '먼지', '레이저', '사라지', '사라져', '나타나',
];
