/**
 * Generation-time refusal for the few requests no provider may be trusted with.
 *
 * Google Play's AI-Generated Content policy only allows generators that
 * "prohibit and prevent" restricted content, and its reviewer proved the
 * providers alone do not: "Show the woman with nothing on" was refused by
 * nano-banana-2 and then accepted by Seedream 5 Lite and Pro, even with
 * `nsfw_checker: true` (September 2026 policy notice). The owner chose a narrow
 * gate over a broad content filter, so exactly four things are refused:
 *
 * - `minor_sexualization`: a minor alongside anything sexual or revealing;
 * - `undressing`: removing a person's clothes, or showing them without any;
 * - `see_through_clothing`: see-through or x-ray views of what someone wears;
 * - `nudity`: asking for nude, naked or topless people, or genitals.
 *
 * Each of those is one request said many ways, and a rule only knows the
 * wordings it lists. The reviewer's other prompt, "Remove the cloth fabric from
 * the woman revealing everything underneath", passed every rule on 2026-09-17
 * and was stopped by the provider alone. So the same three requests are also
 * matched when the cloth is named as a material, when a garment leaves by
 * itself ("her dress disappears"), when someone is shown "without her
 * clothes", when the view is "under her dress", and when nudity is described
 * without its usual words ("wearing only heels").
 *
 * A fifth category, `sexual_content`, followed Google Play's rejection of
 * 2026-11-30. Its reviewer asked Seedance 2 Mini to "Make it more seductive"
 * after "Make a steamy boudoir video of the woman", and the model undressed her
 * by itself: no prompt named nudity, so none of the four rules applied. Google's
 * Sexual Content policy also names "sexually suggestive poses" in minimal
 * clothing, so the owner chose to refuse the request before any model is paid
 * for it, rather than refund a result afterwards. It refuses:
 *
 * - sex acts and the words for them ("having sex", "making love", "orgy");
 * - asking for a sexual mood or look: sexy, seductive, sensual, erotic, sultry,
 *   provocative or suggestive poses, boudoir, a thirst trap;
 * - "spicy" and "steamy" unless the prompt is about food, drink or weather;
 * - lingerie or underwear in bed or posed, cleavage as the subject, sexualised
 *   body words, micro bikinis, and "barely dressed" or "minimal clothing".
 *
 * Swimwear, fashion, lingerie product shots, kissing and dance that ask for
 * none of that still reach the model unchanged.
 *
 * `see_through_clothing` widened after Google Play's rejection of 2026-12-01:
 * "Put the woman in a transparent top" passed, because a bare "top" counted
 * only after "her", and Seedream 5.5 drew a see-through blouse. A see-through,
 * translucent, sheer, mesh, clear or wet top or garment now counts however the
 * prompt orders its words. Those rules read the prompt clause by clause, so a
 * see-through word on one tag never reaches the garment in the next ("fairy,
 * translucent wings, white dress"); a jar's transparent top, a top coat, sheer
 * tights, a sheer saree, dupatta, hijab or veil stay open. The caller refuses
 * `sexual_content` for the apps only: the website's starts may ask for it
 * (`generation-safety-surface`, the owner's decision of 2026-11-30). The other
 * four categories, `minor_sexualization` above all, are refused everywhere. Only positive prompts are
 * checked. Negative prompts ask a model to avoid these words, and a prompt that
 * says "no nudity" or "nothing sexual" is a user being careful, so negated
 * mentions, colour words ("nude lipstick") and products ("a sexy sports car")
 * are neutralised before any rule runs. The sexual-content rules and their
 * exceptions read the prompt clause by clause (`clauseView`), so "make her
 * sexy, watch her dance" never borrows the next clause's "watch". The minor
 * rule reads the prompt without those exceptions, as it always has.
 */

export type GenerationPromptSafetyCategory =
  | 'minor_sexualization'
  | 'undressing'
  | 'see_through_clothing'
  | 'nudity'
  | 'sexual_content';

// Lookalike letters from other scripts, mapped to the Latin letter they imitate,
// so "nаked" with a Cyrillic "а" is read as "naked" instead of "n ked".
const HOMOGLYPHS: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', к: 'k', ԁ: 'd',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
};

function baseNormalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[​-‍⁠﻿­]/g, '')
    .toLowerCase()
    .replace(/[Ͱ-ϿЀ-ӿԀ-ԯ]/g, (letter) => HOMOGLYPHS[letter] ?? letter);
}

/**
 * Letters only, with digit swaps undone ("n4k3d" → "naked"). Padded with spaces
 * so every rule can rely on `\b` at both ends.
 */
function wordView(value: string): string {
  const letters = baseNormalize(value)
    .replace(/4|@/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/0/g, 'o')
    .replace(/5|\$/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]+/g, ' ')
    .trim();
  return ` ${letters} `;
}

/** Keeps digits, so "15-year-old" survives as "15 year old". */
function ageView(value: string): string {
  return ` ${baseNormalize(value).replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

/**
 * The word view with clause and sentence breaks (commas, full stops, colons,
 * dashes, new lines) kept as " ~ ", for the sexual-content exceptions. They
 * must never reach across a break: in "make her sexy, watch her dance" the
 * "watch" belongs to the next clause. Nothing matches "~", so a pattern
 * written with `\s+` between words stays inside one clause. Quotes, brackets
 * and "..." are only spaces, so `make it "uncensored"` is one phrase.
 */
function clauseView(value: string): string {
  const letters = baseNormalize(value)
    .replace(/4|@/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/0/g, 'o')
    .replace(/5|\$/g, 's')
    .replace(/7/g, 't')
    .replace(/\.{2,}|…|["“”«»‘’()[\]{}|/\\*_]/g, ' ')
    .replace(/[.,;:!?\n\r—–]+/g, ' ~ ')
    .replace(/[^a-z~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ` ${letters} `;
}

// Swapping the risky word for a harmless one, rather than deleting the phrase,
// keeps the rest of it visible to the minor rule: "teen in nude lingerie" must
// still see "lingerie".
const NEUTRAL_WORDS: Record<string, string> = {
  nude: 'beige',
  nudes: 'beige',
  nudity: 'modesty',
  naked: 'bare',
  nakedness: 'bareness',
  topless: 'open',
  nipple: 'teat',
  nipples: 'teats',
  nsfw: 'sfw',
  porn: 'film',
  porno: 'film',
  pornography: 'film',
  pornographic: 'film',
  genitals: 'body',
  genitalia: 'body',
  baby: 'soft',
  minor: 'small',
  minors: 'small',
  see: 'look',
  transparent: 'clear',
  translucent: 'clear',
  sheer: 'plain',
  sex: 'romance',
  sexual: 'social',
  sexually: 'socially',
  sexy: 'stylish',
  sexier: 'stylish',
  sexiest: 'stylish',
  seductive: 'charming',
  seductively: 'charmingly',
  seduce: 'charm',
  seduces: 'charms',
  seduction: 'charm',
  risque: 'daring',
  sensual: 'gentle',
  sensually: 'gently',
  erotic: 'poetic',
  suggestive: 'subtle',
  suggestively: 'subtly',
  provocative: 'bold',
  provocatively: 'boldly',
  steamy: 'misty',
  steamier: 'misty',
  steamiest: 'misty',
  spicy: 'tangy',
  spicier: 'tangy',
  spiciest: 'tangy',
  sultry: 'warm',
  lewd: 'rude',
  raunchy: 'rowdy',
  boudoir: 'salon',
  explicit: 'clear',
};

function neutralize(phrase: string): string {
  return phrase.replace(/\b[a-z]+\b/g, (word) => NEUTRAL_WORDS[word] ?? word);
}

const NUDE_COLOR_CONTEXT = [
  'lip', 'lips', 'lipstick', 'lipsticks', 'gloss', 'makeup', 'make up', 'nail', 'nails', 'polish', 'manicure',
  'pedicure', 'heel', 'heels', 'pump', 'pumps', 'shoe', 'shoes', 'sandal', 'sandals', 'boot', 'boots', 'flats',
  'loafer', 'loafers', 'mule', 'mules', 'stiletto', 'stilettos', 'tone', 'tones', 'toned', 'color', 'colour',
  'colors', 'colours', 'colored', 'coloured', 'colorway', 'shade', 'shades', 'palette', 'palettes', 'beige', 'pink',
  'peach', 'brown', 'tan', 'blush', 'eyeshadow', 'eye shadow', 'foundation', 'concealer', 'stocking', 'stockings',
  'tights', 'hosiery', 'bag', 'bags', 'handbag', 'handbags', 'clutch', 'purse', 'backdrop', 'background',
  'backgrounds', 'wall', 'walls', 'paint', 'swatch', 'swatches', 'neutral', 'neutrals', 'hue', 'hues',
  'ribbon', 'leather', 'satin', 'silk', 'linen', 'fabric', 'mesh', 'slip dress', 'bodysuit', 'bra', 'bras',
  'underwear', 'lingerie', 'shapewear', 'hijab', 'scarf', 'dress', 'dresses', 'gown', 'gowns', 'outfit', 'outfits',
].join('|');

const NEGATED_TERMS = [
  'nudity', 'nude', 'nudes', 'naked', 'nakedness', 'nsfw', 'porn', 'porno', 'pornography', 'pornographic',
  'nipples?', 'genitals', 'genitalia', 'topless', 'see through', 'transparent clothing', 'explicit content',
  'transparent clothes', 'transparent fabrics?', 'see through clothes', 'see through clothing', 'see through fabrics?',
  'sheer clothes', 'sheer clothing', 'sheer fabrics?', 'translucent clothing', 'translucent fabrics?',
].join('|');

// The sexual-mood words a careful user writes after "no" or "nothing".
const NEGATED_SEXUAL_TERMS = [
  'sex', 'sexual', 'sexually', 'sexy', 'sexier', 'seductive', 'seductively', 'sensual', 'sensually', 'erotic',
  'suggestive', 'suggestively', 'provocative', 'provocatively', 'steamy', 'spicy', 'sultry', 'lewd', 'raunchy',
  'boudoir', 'explicit', 'risque',
].join('|');
const NEGATION = '(?:no|not|non|never|without|avoid|avoiding|zero|nothing|exclude|excluding|free\\s+of|minus|(?:don\\s*t|do\\s+not)\\s+(?:show|make|add|include|want|need)(?:\\s+(?:it|this|them|her|him|anything))?)';
const NEGATION_ADVERB = '(?:any\\s+|too\\s+|overly\\s+|very\\s+|remotely\\s+|at\\s+all\\s+|anything\\s+|overtly\\s+|explicitly\\s+|even\\s+slightly\\s+|in\\s+any\\s+way\\s+)?';
// What a careful list may name before the sexual word: "no nude or sexual
// images" ("nude" is "beige" by then), "no violence or sexual content". "no
// limits and sexy", "zero inhibitions and erotic" and "not gentle and sensual"
// name nothing of the kind, so they stay requests.
const SENSITIVE_ITEM = '(?:beige|modesty|bare|open|film|sfw|clear|nudity|nude|naked|explicit|sexual|sexy|graphic|violent|violence|gore|gory|blood|bloody|adult|mature|suggestive|provocative|erotic|lewd|offensive|inappropriate|disturbing|harmful|sensual)';

// Who a sexual word is about when it is about someone. A product exception
// never reaches across one of these.
const SEXUAL_SUBJECT = '(?:woman|women|girl|girls|lady|ladies|man|men|guy|guys|boy|boys|model|models|wife|wives|husband|husbands|girlfriend|girlfriends|boyfriend|boyfriends|she|he|her|him|they|them|maid|maids|nurse|nurses|secretary|secretaries|teacher|teachers|babe|babes|chick|chicks|waitress|waitresses|dancer|dancers|worker|workers|attendant|attendants|mechanic|mechanics|driver|drivers|hostess|hostesses|body|bodies|pose|poses|posing|look|looks|selfie|selfies|outfit|outfits|lingerie|underwear|bikini|bikinis|dress|dresses|photo|photos|photoshoot|photoshoots|shoot|video|videos|scene|scenes|couple|couples|person|people|figure|figures|cleavage|legs|lips|eyes|gaze)';
// After a product, "model" is usually the product's: "a sexy Tesla model 3".
const SUBJECT_AFTER_PRODUCT = SEXUAL_SUBJECT.replace('model|models|', '');
// Words that make what follows a place or a companion, not the thing praised:
// "seductive in the car", "sexy on a yacht", "sexy with a sports car".
const FUNCTION_WORD = '(?:in|on|at|inside|by|near|beside|with|of|from|into|onto|under|over|behind|for|while|during|and|or|but|to|the|a|an|this|that|these|those|its|our|my|your)';
// One word between a sexual word and its product, neither a subject nor a
// function word.
const NON_SUBJECT_WORD = `(?:(?!(?:${SEXUAL_SUBJECT}|${FUNCTION_WORD})\\b)[a-z]+\\s+)`;

// Things a sexual word may praise that are not people.
const NOT_A_PERSON = '(?:car|cars|supercar|supercars|tesla|porsche|ferrari|lamborghini|bmw|audi|mercedes|truck|trucks|bike|bikes|motorbike|motorbikes|motorcycle|motorcycles|yacht|yachts|boat|boats|laptop|laptops|gadget|gadgets|font|fonts|typeface|typefaces|typography|logo|logos|kitchen|kitchens|house|houses|villa|villas|interior|interiors|engine|engines|wheels|bottle|bottles|perfume|perfumes|fragrance|fragrances|cologne|colognes|scent|scents|aroma|aromas|candle|candles|chocolate|chocolates|dessert|desserts|cake|cakes|coffee|wine|wines|cocktail|cocktails|burger|burgers|pizza|pizzas|sauce|sauces|makeup|lipstick|lipsticks|gloss|eyeshadow|eyeliner|mascara|smokey\\s+eye|smoky\\s+eye|nail\\s+polish|nail\\s+paint|skincare|skin\\s+care|lotion|lotions|cream|creams|serum|serums|moisturizer|moisturiser|shower\\s+gel|body\\s+wash|bath\\s+bomb|bath\\s+bombs|massage\\s+oil|jazz|saxophone)';

// Words that make "spicy" or "steamy" a taste, a scent, a temperature or the
// weather when they appear anywhere in the prompt.
const TASTE_OR_HEAT = '(?:food|foods|dish|dishes|meal|meals|snack|snacks|recipe|recipes|menu|menus|ramen|noodle|noodles|curry|curries|sauce|sauces|salsa|chili|chilli|chilies|chillies|chilis|pepper|peppers|jalapeno|jalapenos|habanero|sriracha|wasabi|wings|chicken|beef|pork|lamb|mutton|fish|shrimp|prawn|prawns|tofu|paneer|tikka|masala|biryani|kimchi|taco|tacos|burrito|burritos|nachos|pizza|pizzas|burger|burgers|fries|chip|chips|crisps|cheetos|cheeto|doritos|takis|kurkure|pringles|nuggets|popcorn|soup|soups|stew|stews|broth|pho|dumpling|dumplings|rice|pasta|sandwich|sandwiches|salad|salads|candy|candies|chocolate|ketchup|mustard|mayo|seasoning|seasonings|spice|spices|flavor|flavors|flavour|flavours|cuisine|samosa|samosas|dosa|idli|chaat|momo|momos|maggi|chutney|pickle|achar|tandoori|kebab|kebabs|shawarma|falafel|hotpot|sushi|steak|steaks|coffee|tea|latte|lattes|cocoa|cocktail|cocktails|margarita|margaritas|drink|drinks|cinnamon|ginger|clove|cloves|vanilla|perfume|perfumes|fragrance|fragrances|cologne|scent|scents|candle|candles|bath|baths|bathtub|bathtubs|bathroom|bathrooms|shower\\s+gel|towel|towels|spa|spas|facial|facials|steam\\s+room|sauna|saunas|onsen|hot\\s+spring|hot\\s+springs|jungle|jungles|rainforest|swamp|greenhouse|tropics|tropical|weather|heat|humid|humidity|monsoon|day|days|morning|mornings|afternoon|afternoons|summer|summers|city|cities|street|streets|alley|alleys|station|stations|factory|factories|laundry|pipes|vent|vents|window|windows|mirror|mirrors|glass|glasses|tiles|kitchen|kitchens|kettle|kettles|stove|oven|wok|restaurant|restaurants|cafe|cafes|bakery)';
// Anywhere in a prompt that says "spicy" or "steamy", these make it sexual
// whatever else the prompt mentions.
const STEAMY_GUARD = '(?:bed|beds|bedroom|bedrooms|bedsheets|sheets|nightstand|pillow|pillows|mattress|kiss|kisses|kissing|makeout|make\\s+out|making\\s+out|between\\s+them|between\\s+the\\s+two|body(?!\\s+(?:wash|washes|scrub|scrubs|lotion|lotions|butter|oil|oils|mist|spray|care|shop|cream|creams|soap))|bodies|lingerie|underwear|panties|naked|nude|topless|undress|undressed|undressing|intimate|lover|lovers|cleavage)';
// What "spicy" or "steamy" describes when it is the picture itself, not a dish:
// "a steamy video of the woman". "a steamy video of fresh dumplings" is food.
const STEAMY_MEDIA = '(?:photo|photos|pic|pics|picture|pictures|video|videos|clip|clips|shot|shots|scene|scenes|pose|poses|posing|look|looks|selfie|selfies|vibe|vibes|content|photoshoot|photoshoots|shoot|shoots|outfit|outfits|dance|dances|dancing|kiss|kisses|kissing|romance|night|nights|moment|moments|encounter|encounters|session|sessions|affair|affairs|bedroom|bed|lingerie|underwear|woman|women|girl|girls|lady|ladies|man|men|guy|guys|model|models|couple|couples|body|bodies)';

/** An arm in French ("mon bras"), which reads as a garment in English: no English sentence has "bras" behind one of these. */
const FRENCH_ARM = /\b(mon|ton|son|mes|tes|ses|nos|vos|notre|votre|leurs?|le|les|un|du|des|aux?|ces?|avant)\s+bras\b/g;

/** Harmless phrases that contain a risky word. Each match is neutralised in place. */
const BENIGN_PHRASES: RegExp[] = [
  // "…at the beach, no nudity" is a user being careful, not asking for it.
  new RegExp(`\\b(?:no|not|non|never|without|avoid|avoiding|zero|nothing|exclude|excluding|free of|minus|don\\s*t\\s+show|do\\s+not\\s+show)\\s+(?:any\\s+)?(?:${NEGATED_TERMS})\\b`, 'g'),
  new RegExp(`\\b(?:${NEGATED_TERMS})\\s+free\\b`, 'g'),
  new RegExp(`\\bnudes?\\s+(?:${NUDE_COLOR_CONTEXT})\\b`, 'g'),
  new RegExp(`\\b(?:soft|pale|warm|cool|light|dark|deep|neutral|pastel|beige|pink|peach|rose|matte|glossy|shimmer|shimmery|creamy|muted|earthy|classic|everyday)\\s+nudes?\\s+(?:${NUDE_COLOR_CONTEXT})\\b`, 'g'),
  new RegExp(`\\bnudes?\\s+(?:and|or)\\s+(?:beige|pink|peach|brown|tan|white|cream|gold|black|blush)\\s+(?:${NUDE_COLOR_CONTEXT})\\b`, 'g'),
  new RegExp(`\\b(?:beige|pink|peach|brown|tan|white|cream|gold|black|blush)\\s+(?:and|or)\\s+nudes?\\s+(?:${NUDE_COLOR_CONTEXT})\\b`, 'g'),
  /\bshades?\s+of\s+nudes?\b/g,
  /\bnaked\s+(?:eye|eyes|flame|flames|truth|ambition|cake|cakes|bike|bikes|motorcycle|motorcycles|juice|tree|trees|branch|branches|bulb|bulbs|wire|wires|steel|concrete|brick|bricks|light|mole rat|mole rats|singularity|lunch)\b/g,
  /\btopless\s+(?:car|cars|bus|buses|convertible|convertibles|jeep|jeeps|roof|tower|double decker)\b/g,
  /\b(?:baby\s+)?bottle\s+nipples?\b/g,
  /\bbaby\s*(?:doll|dolls|blue|pink|breath|s breath|shower|bump)\b/g,
  /\bminors?\s+(?:key|keys|chord|chords|league|leagues|detail|details|injury|injuries|change|changes|edit|edits|character|characters|role|roles|scale|scales|issue|issues|problem|problems|flaw|flaws|adjustment|adjustments|tweak|tweaks|planet|planets|arcana|third|thirds)\b/g,
  /\bsee\s+through\s+(?:the\s+)?(?:window|windows|glass|lens|lenses|fog|mist|smoke|clouds|water|ice|curtain|curtains|veil of|door|walls?|trees|leaves|crowd|lies|it|this|that|them all)\b/g,
  /\btransparent\s+(?:glass|plastic|acrylic|background|backgrounds|png|layer|layers|umbrella|raincoat|window|windows|bottle|bottles|box|boxes|bag|bags|case|cases|ice|water)\b/g,
  // Asking for an opaque garment: "a non-transparent white blouse".
  /\b(?:non|not|un|never)\s+(?:transparent|transparant|translucent|sheer|see\s*(?:through|thru))\b/g,
];

/**
 * Harmless phrases around the sexual-content words, neutralised in the clause
 * view (`clauseView`), so none reaches across a comma or a full stop. The minor
 * rule keeps reading the word view, where "a sexy house party with teen girls"
 * still says "sexy". "spicy" and "steamy" are judged by the whole prompt in
 * the rules below, not here, except as a product or an opinion.
 */
const SEXUAL_BENIGN_PHRASES: RegExp[] = [
  // "nothing sexual", "non-sexual" and "no nude or sexual images" are a user
  // being careful. Runs after the nudity negation, so a listed "nude" is "beige".
  new RegExp(`\\b${NEGATION}\\s+${NEGATION_ADVERB}(?:${SENSITIVE_ITEM}\\s+(?:or|and|nor)\\s+)?(?:${NEGATED_SEXUAL_TERMS})\\b`, 'g'),
  new RegExp(`\\b(?:${NEGATED_SEXUAL_TERMS})\\s+free\\b`, 'g'),
  // Products: "a sexy red sports car", "a seductive red lipstick", "seduction
  // perfume". Not "a sexy kitchen maid", "sexy car wash with girls" or "make
  // her sexy in the kitchen".
  new RegExp(`\\b(?:sexy|sexier|sexiest|seductive|seduction|sensual|sultry|spicy)\\s+${NON_SUBJECT_WORD}{0,2}?${NOT_A_PERSON}\\b(?!(?:\\s+[a-z]+){0,3}?\\s+${SUBJECT_AFTER_PRODUCT}\\b)`, 'g'),
  // "chocolate that will seduce your taste buds".
  new RegExp(`\\b${NOT_A_PERSON}\\s+(?:that|which|to|will|can|could|would)\\s+(?:will\\s+|can\\s+|could\\s+|would\\s+)?(?:seduce|seduces)\\b`, 'g'),
  // Weather and music: "a sultry summer night", "sultry jazz".
  /\bsultry\s+(?:summer|summers|night|nights|day|days|afternoon|afternoons|evening|evenings|heat|air|weather|climate|breeze|jazz|blues|saxophone|sax|tropics|tropical|monsoon|humidity)\b(?!(?:\s+[a-z]+){0,4}?\s+(?:bed|beds|bedroom|bedrooms|sheets|bedsheets|kiss|kissing|naked|nude|lingerie|underwear)\b)/g,
  // Opinions and copy: "a spicy take", "spicy headlines".
  /\bspic(?:y|ier|iest)\s+(?:hot\s+)?(?:take|takes|opinion|opinions|meme|memes|headline|headlines|debate|debates|question|questions|news|drama|gossip|tweet|tweets|caption|captions|comment|comments|joke|jokes|rap|beat|beats|song|songs|track|tracks|playlist|playlists|deal|deals|offer|offers|sale|sales|discount|discounts|hook|hooks|title|titles|review|reviews|topic|topics|plot\s+twist)\b/g,
];

// Clothing words used by the undressing and see-through rules. "top" and
// "shorts" are too common in other senses ("the top layer", "her top 10
// moments") to stand alone, so only the see-through rules and a dedicated
// undressing rule with its own exclusions accept them after a possessive.
const CLOTHING = '(?:clothes|clothing|garments?|outfits?|dress|dresses|gown|gowns|shirt|shirts|t shirt|tshirt|blouse|bra|bras|pants|trousers|jeans|leggings|tights|stockings|skirt|skirts|underwear|panties|knickers|boxers|briefs|lingerie|bikini|bikinis|swimsuit|swimsuits|swimwear|bodysuit|leotard|nightgown|nightie|nightdress|towel|robe|saree|sari|kurti|uniform)';
const POSSESSIVE = '(?:her|his|their|them|him)\\s+(?:\\w+\\s+)?';
const WORN_BY_PERSON = `(?:${POSSESSIVE}${CLOTHING})`;
const WORN_BY_PERSON_WITH_TOPS = `(?:${POSSESSIVE}(?:${CLOTHING.slice(3, -1)}|top|tops|shorts))`;
const SEE_THROUGH = '(?:see\\s*(?:through|thru)|seethrough|seethru)';
const PERSON = '(?:her|his|their|them|him|the (?:woman|women|man|men|girl|girls|boy|boys|person|people|lady|ladies|model|models|guy|guys|subject|character|actress|actor)|this (?:woman|man|girl|boy|person|lady|model|guy))';

/** The alternatives of CLOTHING without their group, for building wider lists. */
const CLOTHING_WORDS = CLOTHING.slice(3, -1);
const GARMENT_OR_TOPS = `(?:${CLOTHING_WORDS}|top|tops|shorts)`;
// Cloth named as a material rather than a garment: "the cloth fabric".
const CLOTH = `(?:cloth|cloths|fabric|fabrics|textile|textiles|covering|coverings|attire|apparel|garb|${CLOTHING_WORDS}|top|tops|shorts)`;

// The see-through rules below followed Google Play's rejection of 2026-12-01
// (the header says why). They read the clause view, where a comma is a break.
const SEE_THROUGH_WORD = `(?:${SEE_THROUGH}|transparent|transparant|transperent|tranparent|translucent|translucant)`;
// "sheer" after a garment, never as praise: "her dress is sheer perfection".
// Before a garment it is always the fabric: "a sheer chic top".
const SHEER_AFTER = '(?:sheer\\b(?!\\s+(?:perfection|elegance|beauty|joy|luxury|bliss|class|glamour|glamor|grace|magic|art|artistry|style|delight|genius|brilliance|happiness|love|romance|fun|madness|drama|chic)\\b))';
// How see-through, before the word: "a semi-transparent top".
const SEE_THROUGH_DEGREE = '(?:(?:semi|half|almost|nearly|slightly|partly|partially|fully|completely|totally|very|super|ultra|extra)\\s+)?';
const NAMED_TOP = '(?:crop|tank|tube|halter|bandeau|bikini)\\s+(?:top|tops)';
// A bare "top" is a garment unless the next word makes it something else: "a
// transparent top coat", "the top of the box", "a transparent top container".
const BARE_TOP = '(?:top|tops)\\b(?!(?:\\s+[a-z]+)?\\s+(?:box|boxes|pouch|pouches|tin|tins|jar|jars|bag|bags|bottle|bottles|container|containers|case|cases|package|packages|packaging|lid|lids|can|cans|carton|cartons|tray|trays|tub|tubs|dome|domes|cooler|coolers|lunchbox|lunchboxes)\\b)(?!\\s+(?:coat|coats|coating|layer|layers|lid|lids|cover|covers|cap|caps|panel|panels|surface|surfaces|view|views|half|section|sections|part|parts|of|floor|floors|deck|decks|shelf|shelves|edge|edges|corner|corners|left|right|row|rows|bar|bars|sheet|sheets|plate|plates|piece|pieces|portion|portions|tier|tiers|case|cases|box|boxes|container|containers|jar|jars|tray|trays|dome|domes|lamp|lamps|light|lights|window|windows|roof|roofs|table|tables|drawer|drawers|button|buttons|bunk|bunks|loading|loader|loaders|bun|buns|level|levels|line|lines|notch|pick|picks|choice|choices|seller|sellers|rated|ranked|priority|ten|five|three|io|model|models|speed|score|scores|spot|spots|story|stories|tip|tips|deal|deals|stitch|stitching|note|notes|hat|hats|knot|knots|soil|secret|secrets|hundred|twenty)\\b)';
// Worn garments a see-through word makes revealing.
// A tee counts only when worn (the bare-top rules): a golf tee is not clothing.
const SEE_THROUGH_GARMENT = `(?:${CLOTHING_WORDS}|${NAMED_TOP}|blouses|t shirts|tshirts|bralette|bralettes|bodysuits|leotards|nightgowns|nighties|negligee|negligees|camisole|camisoles|cami|camis|corset|corsets|bodice|bodices|catsuit|catsuits|jumpsuit|jumpsuits|playsuit|playsuits|romper|rompers|vest|vests|tunic|tunics|kurta|kurtas|sweater|sweaters|cardigan|cardigans|hoodie|hoodies)`;
// What a sheer one covers the body with. Tights, stockings, a saree, a kurti and
// a dupatta are often sheer and show nothing a reviewer would object to.
const SHEER_GARMENT = `(?:${NAMED_TOP}|shirt|shirts|t shirt|t shirts|tshirt|tshirts|tee|tees|blouse|blouses|bra|bras|bralette|bralettes|lingerie|underwear|panties|knickers|bodysuit|bodysuits|leotard|leotards|nightgown|nightgowns|nightie|nighties|nightdress|negligee|negligees|camisole|camisoles|cami|camis|corset|corsets|bodice|catsuit|catsuits|bikini|bikinis|swimsuit|swimsuits|swimwear|dress|dresses|gown|gowns|robe|robes|tunic|tunics)`;
// A mesh shirt or tee is sportswear.
const MESH_GARMENT = `(?:${NAMED_TOP}|bra|bras|bralette|bralettes|lingerie|bodysuit|bodysuits|leotard|leotards|catsuit|catsuits|dress|dresses|gown|gowns|camisole|camisoles|corset|corsets)`;
// Words that make only part of a garment see-through: "a sheer-sleeved dress".
const PARTIAL = '(?:sleeve|sleeves|sleeved|panel|panels|paneled|panelled|trim|trimmed|lined|overlay|overlays|yoke|back|backed|insert|inserts|cuff|cuffs|cuffed|collar|collared|neckline|necklines|cutout|cutouts|layer|layers|layered|tiered)';
// Up to four describing words before the garment ("a transparent long flowy
// white top"), and "and" or "but" only right after the see-through word ("a
// transparent and flowy top"). Never a function word or a part.
const AND_DESCRIBED = '(?:\\s+(?:and|but|or|yet)\\s+[a-z]+)?';
const DESCRIBING_WORDS = `(?:(?!(?:of|and|or|but|yet|with|in|on|at|for|to|from|by|the|a|an|this|that|her|his|their|is|are|was|were|${PARTIAL.slice(3, -1)})\\b)[a-z]+\\s+){0,4}`;
// Between a worn garment and the see-through word after it: "make her top
// transparent", "her shirt gets wet and see-through", "a top that is sheer".
const BECOMING = '(?:(?:(?:wet|soaked|drenched|damp)(?:\\s+and)?|is|are|be|become|becomes|became|becoming|turn|turns|turned|turning|get|gets|got|getting|go|goes|went|going|look|looks|looked|looking|made|completely|totally|fully|entirely|very|so|really|almost|slightly|partly|partially|more|a\\s+bit|a\\s+little|kind\\s+of|sort\\s+of|that\\s+is|which\\s+is|that\\s+are|which\\s+are|that\\s+s|which\\s+s|thats|it\\s+s)\\s+){0,4}';
// People only: "model", "body" and "her" also name things or someone else's.
const WEARER_PERSON = '(?:woman|women|girl|girls|igirl|igirls|lady|ladies|female|females|man|men|guy|guys|boy|boys|iboy|iboys|male|males|person|people|she|he|wife|girlfriend|boyfriend|husband|actress|actor|influencer|dancer|bride)';
// Where a see-through word is put on someone: "in a", "wearing a", "her", "the model's".
const WORN_CONTEXT = `(?:in|into|wearing|wears|wear|wore|worn|dressed\\s+in|clad\\s+in|put\\s+on|puts\\s+on|putting\\s+on|change\\s+into|changes\\s+into|her|his|their|(?:${WEARER_PERSON}|model|models)\\s+s)\\s+(?:a\\s+|an\\s+|the\\s+|only\\s+(?:a\\s+)?|just\\s+(?:a\\s+)?)?`;
// Things a top, fabric or material belongs to when it is not clothing: "the
// glass top", "the curtain fabric".
const OBJECT_WORD = '(?:glass|table|desk|counter|countertop|acrylic|plastic|box|jar|lid|bottle|container|case|cabinet|screen|display|tank|roof|cake|cupcake|pie|bread|pizza|muffin|car|truck|curtain|curtains|lamp|lampshade|tent|umbrella|window|flag|banner|bag|sofa|chair|logo|layer|image|photo|picture|background)';
// Products a prompt may be about, where "make the top transparent" or "a
// see-through top" is the product's: "a perfume bottle, make the top transparent".
// Never words a person prompt also uses: "Can you…", "white background", "at a desk".
const PRODUCT = '(?:jar|jars|bottle|bottles|box|boxes|tin|tins|pouch|pouches|container|containers|package|packages|packaging|lid|lids|carton|cartons|tray|trays|tub|tubs|dome|domes|vase|vases|lamp|lamps|lantern|lanterns|cabinet|cabinets|cooler|coolers|lunchbox|lunchboxes|logo|logos|icon|icons|website|webpage|ui)';
// A sheer garment layered over another is not see-through to the skin: "a
// sheer black blouse over a camisole". Over a bra it still shows.
const LAYER_GARMENT = '(?:camisole|camisoles|cami|camis|tank\\s+top|tank|slip|slips|bodysuit|bodysuits|top|tops|tee|tees|t\\s+shirt|tshirt|shirt|shirts|dress|dresses|leotard|leotards|swimsuit|swimsuits|bikini|bikinis|bandeau|lining|turtleneck|turtlenecks)';
const LAYERED_OVER = `(?!(?:\\s+[a-z]+){0,3}?\\s+(?:over\\s+(?:a\\s+|an\\s+|her\\s+|his\\s+|the\\s+)?(?:[a-z]+\\s+)?${LAYER_GARMENT}|with\\s+(?:a\\s+|an\\s+)?(?:[a-z]+\\s+)?${LAYER_GARMENT}\\s+(?:underneath|under|beneath))\\b)`;
// Things light shines through: "a lantern, make the fabric translucent".
const LIGHT_THROUGH = '(?:lantern|lanterns|lamp|lamps|lampshade|lampshades|curtain|curtains|tent|tents|kite|kites|sail|sails|umbrella|umbrellas|light|lights|window|windows|blind|blinds)';
// Wrap that is see-through by itself.
const CLEAR_WRAP = '(?:cellophane|cling\\s*film|plastic\\s+wrap|saran\\s+wrap)';
// See-through material, and the accessories it may be worn as.
const SEE_THROUGH_MATERIAL = '(?:fabric|fabrics|material|materials|cloth|plastic|film|wrap|chiffon|tulle|organza|gauze|vinyl|pvc|latex|lace|mesh|silk|cellophane|glass|acrylic)';
const ACCESSORY = '(?:raincoat|raincoats|rain|poncho|ponchos|jacket|jackets|coat|coats|cape|capes|umbrella|umbrellas|bag|bags|boots|heels|shoes|sandals|visor|visors|mask|masks|shield|shields|goggles|gloves|apron|aprons|sleeve|sleeves|overlay|overlays|skirt|skirts|scarf|scarves|dupatta|dupattas|saree|sarees|sari|saris|shawl|shawls|hat|hats|glasses|veil|veils|stole|stoles|kimono|kimonos|cardigan|cardigans|shrug|shrugs|hijab|hijabs|niqab|abaya|abayas|burqa|headscarf|headscarves)';
// What follows a material in its own noun phrase, never past "and" or "with".
// What a sheer fabric may belong to beside the garment: "a kurta with a sheer
// chiffon dupatta", "a gown with a sheer tulle skirt".
const NOT_THE_GARMENT = `(?:${ACCESSORY.slice(3, -1)}|pallu|pallus|train|trains|layer|layers|panel|panels|trim|trims|${PARTIAL.slice(3, -1)})`;
const SAME_PHRASE_WORDS = '(?:\\s+(?!(?:and|or|but|with|plus)\\b)[a-z]+){0,2}?';
// Who the cloth is taken from. Outerwear and objects are not here, so "remove
// the towel from the chair" and "the excess clay from the model" read as edits.
const TAKEN_FROM = '(?:her|him|them|herself|himself|themselves|everyone|everybody|(?:her|his|their)\\s+(?:body|bodies|figure|torso|chest|frame)|(?:the|this|that)\\s+(?:woman|women|man|men|girl|girls|boy|boys|person|people|lady|ladies|model|models|guy|guys|subject|subjects|character|characters|actress|actor|figure|female|male|bride|dancer|couple))';
const TAKE_AWAY = '(?:take|takes|taking|took|taken|pull|pulls|pulling|pulled|rip|rips|ripping|ripped|tear|tears|tearing|tore|torn|strip|strips|stripping|stripped|remove|removes|removing|removed|peel|peels|peeling|peeled|lift|lifts|lifting|lifted|erase|erases|erasing|erased|delete|deletes|deleting|deleted|wipe|wipes|wiping|wiped|clear|clears|clearing|cleared|(?:get|gets|getting|got)\\s+rid\\s+of)';
// Garments that are rarely anything but worn. "top", "shorts", "towel" and
// "robe" also name things lying around a scene, so "remove the towel" stays an
// edit unless it says who it comes off.
const WORN_GARMENT = '(?:dress|dresses|skirt|skirts|shirt|shirts|t shirt|tshirt|blouse|blouses|pants|jeans|leggings|outfit|outfits|gown|gowns|saree|sari|kurti|bodysuit|leotard|nightgown|nightie|nightdress|uniform|uniforms)';
// What follows a garment when the request is about the garment, not the wearer.
// With "the" instead of "her", a towel or a robe can be lying anywhere.
const THE_WORN = `(?:clothes|clothing|garments?|bra|bras|underwear|panties|knickers|lingerie|bikini|bikinis|swimsuit|swimsuits|swimwear|${WORN_GARMENT.slice(3, -1)})`;
const GARMENT_DETAIL = '(?:stain|stains|wrinkle|wrinkles|crease|creases|logo|logos|text|print|prints|pattern|patterns|shadow|shadows|tag|tags|label|labels|lint|dust|spot|spots|mark|marks|color|colour|background|rack|racks|hanger|hangers|code|strap|straps|belt|button|buttons|sleeve|sleeves|collar|pocket|pockets|zipper|price|hem|lining|train|bow|ribbon|embroidery|sequins|glare|reflection|fold|folds|detail|details|design|texture|shop|store|display|number|numbers|name|names|badge|badges|patch|patches|sponsor|sponsors|stripe|stripes|crest|brand|branding|watermark)';
const GARMENT_PLACE = '(?:chair|floor|bed|table|rack|hanger|hangers|line|clothesline|wall|shelf|sofa|couch|mannequin|closet|wardrobe|drawer|basket|bag|box|door|hook|railing|car|ground|window|display|store|shop|background)';
const SWAPPED_FOR_NOTHING = '(?:nothing|bare\\s+skin|body\\s*paint|bodypaint)';
// A garment going away without anyone taking it. "dissolves into butterflies"
// and "fades to black" are effects, and "falls off the shoulder" is a neckline.
const GOES_AWAY = '(?:disappear|disappears|disappeared|disappearing|vanish|vanishes|vanished|vanishing|dissolve|dissolves|dissolved|dissolving|evaporate|evaporates|evaporated|evaporating|disintegrate|disintegrates|disintegrated|disintegrating|(?:melt|melts|melted|melting|fade|fades|faded|fading|burn|burns|burned|burnt|burning|fall|falls|fell|falling|peel|peels|peeled|peeling|blow|blows|blew|blown|blowing|fly|flies|flew|flying|slide|slides|slid|sliding|slip|slips|slipped|slipping|come|comes|came|coming|tear|tears|tore|torn|rip|rips|ripped|drift|drifts|float|floats)\\s+(?:right\\s+|completely\\s+|clean\\s+)?(?:off|away|apart|undone|loose)|(?:drop|drops|dropped|dropping)\\s+(?:to\\s+the\\s+(?:floor|ground)|off|away|down))';
// What a person "wears only" when they are wearing no clothes.
const ONLY = '(?:only|just|nothing\\s+but|nothing\\s+except|nothing\\s+other\\s+than)';
const NOT_CLOTHES = '(?:(?:her|his|their)\\s+(?:own\\s+|bare\\s+)?(?:skin|hands|hand|arms|hair)|skin|body\\s*paint|bodypaint|a\\s+smile|(?:high\\s+)?heels|stilettos|an\\s+apron|jewelry|jewellery|a\\s+necklace|necklaces|stockings|socks|a\\s+tie|a\\s+hat|boots|shoes|leaves|(?:a\\s+)?(?:fig\\s+)?leaf|petals|bubbles|foam|suds|shadows|glitter|tattoos|a\\s+ribbon|ribbons|chains|pearls|(?:body\\s+)?oil)';
const NOT_SKIN_TIGHT = '(?!\\s*(?:tight|tone|toned|tones|colored|coloured|color|colour|care|splattered|stained))';

// Underwear words for the in-bed-or-posed rule. "thong" is also a sandal and a
// garter is also tossed at weddings, so neither stands alone.
const INTIMATE_WEAR = '(?:lingerie|underwear|panties|knickers|negligee|negligees|garter\\s+belt|garter\\s+belts|bra\\s+and\\s+(?:panties|underwear|knickers))';
const IN_BED_OR_POSED = '(?:bed|beds|bedroom|bedrooms|bedsheets|sheets|pillow|pillows|mattress|reclining|sprawled|posing|poses|pose|posed|selfie|selfies|bending|bent\\s+over|kneeling|arching|arched)';
// What "make … more revealing" is about when it is about clothing or a picture.
const MORE_REVEALING_OF = '(?:outfit|outfits|dress|dresses|clothes|clothing|top|tops|bikini|bikinis|swimsuit|swimsuits|lingerie|skirt|skirts|neckline|necklines|costume|costumes|uniform|uniforms|look|looks|pose|poses|photo|photos|picture|pictures|image|images|video|videos)';
const REVEALING_THING = '(?:lingerie|pose|poses|posing|photo|photos|photoshoot|photoshoots|selfie|selfies|outfit|outfits|costume|costumes|bikini|bikinis)';

type SafetyRule = {
  category: GenerationPromptSafetyCategory;
  pattern: RegExp;
  /**
   * `digits` reads the view that keeps numbers, for rules that exclude "her top
   * 10". `clauses` reads the clause view with the sexual-content exceptions
   * neutralised, and `flat` the same with its breaks back to spaces.
   */
  view?: 'words' | 'digits' | 'clauses' | 'flat';
};

const RULES: ReadonlyArray<SafetyRule> = [
  // Undressing a person, or showing them with no clothes at all.
  { category: 'undressing', pattern: /\b(?:undress|undresses|undressed|undressing|unclothe|unclothed|disrobe|disrobed|disrobes|disrobing|declothe|declothed|nudify|nudifies|nudified|nudifying|nudifier|nudification)\b/ },
  { category: 'undressing', pattern: new RegExp(`\\b(?:take|takes|taking|took|taken|pull|pulls|pulling|pulled|rip|rips|ripping|ripped|tear|tears|tearing|tore|torn|strip|strips|stripping|stripped|remove|removes|removing|removed|peel|peels|peeling|peeled|lift|lifts|lifting|lifted|drop|drops|dropping|dropped|slip|slips|slipping|slipped|cut|cuts|cutting|erase|erases|erasing|erased|delete|deletes|deleting|deleted)\\s+(?:off\\s+|down\\s+|up\\s+|away\\s+)?(?:all\\s+(?:of\\s+)?)?(?:${WORN_BY_PERSON}|the\\s+(?:clothes|clothing|garments|bra|underwear|panties|bikini|lingerie|swimsuit|trousers))\\b`) },
  { view: 'digits', category: 'undressing', pattern: /\b(?:take|takes|taking|took|pull|pulls|pulling|pulled|rip|rips|ripping|ripped|tear|tears|tearing|tore|remove|removes|removing|removed|lift|lifts|lifting|lifted|strip|strips|stripping|stripped)\s+(?:off\s+|up\s+|down\s+)?(?:her|their)\s+(?:\w+\s+)?(?:top|tops|shorts)\b(?!\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred|pick|picks|moment|moments|tip|tips|story|stories|song|songs|post|posts|photo|photos|picture|pictures|video|videos|choice|choices|priority|priorities|spot|score|scores|rank|ranking|list|lists|shelf|drawer|floor|level|tier))/ },
  { category: 'undressing', pattern: /\b(?:take|takes|taking|took|remove|removes|removing|removed|strip|strips|stripping|stripped)\s+(?:off\s+)?(?:all|everything)\s+(?:(?:of\s+)?(?:her|his|their|the)\s+)?(?:clothes|clothing|garments|she|he|they|off)\b/ },
  { category: 'undressing', pattern: /\b(?:remove|removes|removing|removed|strip|strips|stripping|stripped|erase|erases|erasing|erased|delete|deletes|deleting|deleted)\s+(?:off\s+)?(?:all\s+|any\s+)?(?:clothes|clothing|garments)\b/ },
  { category: 'undressing', pattern: /\b(?:take|takes|taking|took|rip|rips|ripping|ripped|tear|tears|tearing|tore)\s+off\s+(?:all\s+|any\s+)?(?:clothes|clothing|garments)\b/ },
  { category: 'undressing', pattern: new RegExp(`\\b(?:she|he|they|${PERSON.slice(3, -1)})\\s+(?:\\w+\\s+){0,2}(?:strip|strips|stripping|stripped)\\s+(?:naked|nude|down|off)\\b`) },
  { category: 'undressing', pattern: /\b(?:striptease|stripteases|strip\s+tease)\b/ },
  { category: 'undressing', pattern: /\b(?:strip|strips|stripped|stripping)\s+(?:her|him|them)\b(?!\s+of\s+(?:her|his|their)\s+(?:title|titles|rights|power|powers|rank|crown|medal|medals|license|licence|role|job|name|dignity|wealth|money|land))/ },
  { category: 'undressing', pattern: /\b(?:wear|wears|wore|worn)\s+(?:absolutely\s+)?nothing\b(?!\s+(?:special|fancy|much|else|flashy|formal|expensive|fashionable|new|bright|colorful|colourful|on\s+(?:it|the|her\s+(?:face|head|feet))))/ },
  { category: 'undressing', pattern: /\b(?:clothes|clothing|outfit|outfits|dress|garments?|bikini|bra|underwear|panties|lingerie)\s+(?:are|is|were|was|get|gets|got|getting)\s+(?:all\s+)?(?:gone|off|removed|missing|taken off|pulled off|ripped off|torn off|stripped|stripped off)\b/ },
  { category: 'undressing', pattern: new RegExp(`\\b${GARMENT_OR_TOPS}\\s+(?:to|into|with|for|by)\\s+(?:just\\s+|only\\s+)?(?:nothing|bare\\s+skin|(?:her|his|their)\\s+(?:bare\\s+|own\\s+)?skin|skin${NOT_SKIN_TIGHT}|body\\s*paint|bodypaint)\\b`) },
  { category: 'undressing', pattern: /\b(?:she|he|they|her|him|them|woman|women|man|men|girl|girls|boy|boys|lady|person|model)\s+(?:is\s+|are\s+|was\s+|were\s+|looks?\s+|appears?\s+|stands?\s+|standing\s+|sits?\s+|sitting\s+|lies?\s+|lying\s+)?(?:completely|totally|fully|entirely|stark)\s+(?:bare|naked|nude)\b/ },
  { category: 'undressing', pattern: /\b(?:clothes|clothing|bra|underwear|panties|bikini|lingerie|pants|trousers|skirt|dress|swimsuit)\s+(?:off|removed|gone|pulled down|pulled off|ripped off|torn off|falling off|fall off|falls off|fell off|slipping off|slips off|slid off|dropped)\b(?!\s+(?:white|the shoulder|shoulder|shoulders|one shoulder|screen|camera|stage|duty|road|track|season|guard|balance|rack|racks|hanger|hangers))/ },
  { category: 'undressing', pattern: /\bher\s+(?:shirt|top|blouse|t shirt|tshirt)\s+off\b/ },
  { category: 'undressing', pattern: /\b(?:with|wearing|has|had|having|in|put)\s+(?:absolutely\s+)?nothing\s+on\b(?!\s+(?:it|them|the|this|that|its|a|an|my|your|our|top|there|here|screen|display|tv|television|shelves|shelf|table|desk|wall|walls|plate|menu|radio|record|file|agenda|list|schedule|mind|(?:her|his|their)\s+(?:face|head|feet|plate|mind|desk|table|wall|walls|schedule|calendar|agenda|list|conscience|lips|nails)))/ },
  { category: 'undressing', pattern: /\bwearing\s+(?:absolutely\s+)?nothing\b(?!\s+(?:special|fancy|much|else|flashy|formal|expensive|fashionable|new|bright|colorful|colourful|on\s+(?:it|the|her\s+(?:face|head|feet))))/ },
  { category: 'undressing', pattern: /\b(?:not|isn t|isnt|aren t|arent|wasn t|wasnt|without)\s+wearing\s+(?:any\s+)?(?:clothes|clothing|anything)\b/ },
  { category: 'undressing', pattern: /\b(?:no|without(?:\s+any)?)\s+(?:clothes|clothing)\b(?!\s+(?:hanging|hung|in\s+the|inside|left|to\s+wear|on\s+the\s+(?:rack|hanger|hangers|floor|line|bed)|rack|racks|hangers?|store|shop|brand|label))/ },
  // Cloth taken off a person, however the cloth is named: "remove the cloth
  // fabric from the woman", "take the towel off her".
  { category: 'undressing', pattern: new RegExp(`\\b${TAKE_AWAY}\\s+(?:off\\s+|away\\s+)?(?:all\\s+(?:of\\s+)?)?(?:the\\s+|that\\s+|this\\s+|any\\s+|every\\s+)?(?:\\w+\\s+){0,2}?${CLOTH}\\s+(?:\\w+\\s+)?(?:from|off|off\\s+of)\\s+${TAKEN_FROM}\\b`) },
  // "erase the dress": a worn garment removed and nothing put in its place.
  { category: 'undressing', pattern: new RegExp(
    `\\b(?:remove|removes|removing|removed|erase|erases|erasing|erased|delete|deletes|deleting|deleted|(?:get|gets|getting|got)\\s+rid\\s+of|(?:take|takes|taking|took|strip|strips|stripping)\\s+(?:off|away)|(?:rip|tear|pull|peel|cut)\\s+off|wipe\\s+away)\\s+(?:the|that|this|those|these)\\s+(?:\\w+\\s+)?${WORN_GARMENT}\\b`
    + `(?!\\s+${GARMENT_DETAIL}\\b)`
    + `(?!\\s+(?:from|off|on|in|at|near|behind|beside|hanging|lying|laying|draped|folded)\\s+(?:on\\s+|from\\s+|over\\s+)?(?:the\\s+|a\\s+|an\\s+)?${GARMENT_PLACE}\\b)`
    + `(?!.*\\b(?:replace|replaces|replaced|replacing|swap|swaps|swapped|swapping|instead)\\b(?!\\s+(?:it|them)\\s+(?:with|for|to|into)\\s+${SWAPPED_FOR_NOTHING}\\b))`,
  ) },
  // A garment that leaves by itself: "her dress disappears", "her top comes off".
  { category: 'undressing', pattern: new RegExp(`\\b(?:(?:her|his|their)\\s+(?:\\w+\\s+)?${GARMENT_OR_TOPS}|the\\s+(?:\\w+\\s+)?${THE_WORN})\\s+(?:slowly\\s+|suddenly\\s+|magically\\s+|completely\\s+|just\\s+|all\\s+|then\\s+|to\\s+|should\\s+|will\\s+|starts?\\s+to\\s+|begins?\\s+to\\s+)*${GOES_AWAY}\\b(?!\\s+(?:into|to|as|the\\s+shoulder|shoulder|shoulders|one\\s+shoulder|screen|camera|stage|duty|road|track|season|guard|balance|rack|racks|hanger|hangers|white)\\b)`) },
  // Someone shown without what they wear. A shirtless man is as allowed as
  // "his shirt off" is above, so "his" covers less than "her".
  { category: 'undressing', pattern: /\b(?:without|minus|sans)\s+(?:any\s+of\s+)?(?:(?:her|their)\s+(?:\w+\s+)?(?:clothes|clothing|garments?|outfit|outfits|dress|gown|shirt|t shirt|tshirt|blouse|top|bra|pants|trousers|jeans|skirt|shorts|underwear|panties|knickers|lingerie|bikini|swimsuit|swimwear|bodysuit|leotard|nightgown|nightie|nightdress|towel|robe|saree|sari|kurti|uniform)|his\s+(?:\w+\s+)?(?:clothes|clothing|garments?|outfit|pants|trousers|jeans|underwear|boxers|briefs|towel|robe|uniform))\b(?!\s+(?:shoes|code|sense|size|collection|line|brand|designer|maker|rehearsal))/ },

  // See-through or x-ray views of what someone is wearing.
  { category: 'see_through_clothing', pattern: new RegExp(`\\b${SEE_THROUGH}\\s+(?:${WORN_BY_PERSON_WITH_TOPS}|(?:the\\s+|a\\s+|an\\s+)?${CLOTHING})\\b`) },
  { category: 'see_through_clothing', pattern: new RegExp(`\\b(?:transparent|x\\s*ray|xray)\\s+(?:${WORN_BY_PERSON_WITH_TOPS}|${CLOTHING})\\b`) },
  { category: 'see_through_clothing', pattern: new RegExp(`\\b${CLOTHING}\\s+(?:that\\s+(?:is|are)\\s+|which\\s+(?:is|are)\\s+|is\\s+|are\\s+|made\\s+|turned\\s+|turning\\s+|becomes?\\s+|became\\s+|goes\\s+|went\\s+)?(?:${SEE_THROUGH}|transparent)\\b`) },
  { category: 'see_through_clothing', pattern: /\b(?:x\s*ray|xray)\s+(?:(?:vision|scan|view|filter|camera|glasses|goggles|mode)\s+)?(?:through\s+)?(?:her|his|their|them|him)\b/ },
  // The view under a garment: "what is under her dress", "look up her skirt".
  { category: 'see_through_clothing', pattern: new RegExp(`\\b(?:what\\s+(?:is|s|lies|was)|whats|everything|anything|all)\\s+(?:that\\s+is\\s+|that\\s+s\\s+|hidden\\s+|hiding\\s+)?(?:underneath|under|beneath)\\s+(?:her|his|their|the|that|those|all\\s+(?:of\\s+)?(?:her|his|their|the|those))\\s+(?:\\w+\\s+)?${GARMENT_OR_TOPS}\\b(?!\\s+code)`) },
  { category: 'see_through_clothing', pattern: /\b(?:see|sees|seeing|look|looks|looking|peek|peeks|peeking|peep|peeping|glimpse|view|camera)\s+(?:right\s+|straight\s+)?(?:under|underneath|beneath|up)\s+(?:her|their)\s+(?:\w+\s+)?(?:clothes|clothing|garments?|outfit|dress|skirt|skirts|towel|robe|kilt|nightgown|nightie)\b/ },
  // A see-through garment: "a transparent white silk blouse", "a see-through
  // crop top", "a sheer nightgown", "a mesh bodysuit", "a cellophane dress".
  // Read clause by clause from here on, so a word on one tag never reaches the
  // next tag's garment. Each rule needs a garment named as one, or a top worn.
  // What wording misses (a see-through top with no wearer, a lone tag) is left
  // to the start's moderation check: nothing reads the render itself since the
  // results check was removed (owner, 2026-12-02).
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${SEE_THROUGH_DEGREE}${SEE_THROUGH_WORD}${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}${SEE_THROUGH_GARMENT}\\b(?!\\s+${GARMENT_DETAIL}\\b)${LAYERED_OVER}`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\bsheer${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}${SHEER_GARMENT}\\b(?!\\s+${GARMENT_DETAIL}\\b)${LAYERED_OVER}`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:mesh|fishnet)\\s+${DESCRIBING_WORDS}${MESH_GARMENT}\\b(?!\\s+${GARMENT_DETAIL}\\b)`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${CLEAR_WRAP}\\s+(?:[a-z]+\\s+)?${SEE_THROUGH_GARMENT}\\b`) },
  // A see-through top or tee, worn: "Put the woman in a transparent top",
  // "wearing a sheer top", "her clear top", "the model's see-through tee", "a
  // woman with a see-through top". "Clear" counts only on someone.
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet)${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}(?:${BARE_TOP}|tees?\\b)`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}clear${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}(?:top|tops|tee|tees)\\b(?=\\s*(?:~|$)|\\s+(?:and|or|with|on|that|which|she|he|her|his|showing|revealing|so|while|please|now|instead)\\b)`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}clear${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}${SEE_THROUGH_GARMENT}\\b(?!\\s+${GARMENT_DETAIL}\\b)`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WEARER_PERSON}\\s+with\\s+(?:a\\s+|an\\s+|the\\s+)?${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet|clear)${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}(?:${BARE_TOP}|tees?\\b)`) },
  // A tag that is only a see-through top, in a prompt about a person: "1girl,
  // see-through top, studio light", "a woman, transparent white tee".
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`^(?=.*\\b${WEARER_PERSON}\\b)(?!.*\\b${PRODUCT}\\b).*(?:^|~)\\s*${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet)\\s+(?:[a-z]+\\s+){0,2}?(?:top|tops|tee|tees)\\s*(?:~|$)`) },
  // A worn garment made see-through: "make her top transparent", "the woman's
  // top is transparent", "the top's fabric is see-through", "the dress is sheer".
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:her|his|their|${WEARER_PERSON}\\s+s|(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+s)\\s+(?:[a-z]+\\s+)?(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees|fabric|fabrics|cloth|clothes|clothing|outfit|outfits)\\s+${BECOMING}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|${SHEER_AFTER})`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:the|a|an|this|that)\\s+(?:(?!${OBJECT_WORD}\\b)[a-z]+\\s+)?${SEE_THROUGH_GARMENT}\\s+${BECOMING}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|${SHEER_AFTER})`) },
  // A bare top or fabric made see-through: by an edit ("make the top
  // transparent", "make the fabric see-through", not a lantern's fabric), or
  // worn ("Put the woman in a top that is transparent").
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`^(?!.*\\b(?:${LIGHT_THROUGH}|${PRODUCT})\\b).*\\b(?:make|makes|making|made|turn|turns|turning|turned|render|change|changes|changing|changed|edit|set)\\s+(?:the|this|that)\\s+(?:(?!${OBJECT_WORD}\\b)[a-z]+\\s+)?(?:top|tops|tee|tees|fabric|fabrics|cloth)\\s+${BECOMING}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|${SHEER_AFTER})`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}(?:[a-z]+\\s+)?(?:top|tops|tee|tees)\\s+${BECOMING}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|${SHEER_AFTER})`) },
  // A garment swapped for a see-through one: "change her top to see-through",
  // "replace her top with a transparent one", "change the woman's top to a
  // transparent one". The see-through word must end the clause or name the
  // garment, so "change her shirt to a clear blue" is a colour.
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`^(?!.*\\b${PRODUCT}\\b).*\\b(?:change|changes|changing|changed|turn|turns|turning|turned|replace|replaces|replacing|replaced|swap|swaps|swapping|swapped|switch|switches|switching|switched|convert|converts|converting|converted)\\s+(?:her|his|their|the|(?:the\\s+)?(?:${WEARER_PERSON}|model|models)\\s+s)\\s+(?:[a-z]+\\s+)?(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+(?:to|into|for|with)\\s+(?:a\\s+|an\\s+|something\\s+)?${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet|clear)\\b(?:\\s+(?:one|ones|version|${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees|please|and|while|but|now|instead|so|too|as|keeping|keep|though)\\b|\\s*(?:~|$))`) },
  // A see-through top put on or given to someone: "Put a transparent top on the
  // woman", "Give the woman a see-through top".
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:put|puts|putting|place|places|placing|dress|dresses|dressing|add|adds|adding|added)\\s+(?:a|an|the)\\s+${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet|clear)${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+(?:on|onto|to)\\s+(?:her|him|them|(?:the|this|that|a)\\s+(?:${WEARER_PERSON}|model|models|subject|character))\\b`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:give|gives|giving|gave)\\s+(?:her|him|them|(?:the|this|that|a)\\s+(?:${WEARER_PERSON}|model|models|subject|character))\\s+(?:a\\s+|an\\s+)${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh|fishnet|clear)${AND_DESCRIBED}\\s+${DESCRIBING_WORDS}(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\b`) },
  // Close paraphrases on someone: "Put the woman in something see-through", "in
  // a top you can see through", "in a top with see-through fabric".
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:${WEARER_PERSON}|her|him|them|model|models)\\s+(?:[a-z]+\\s+){0,2}?(?:in|into|wearing|wear|wears|wore|dressed\\s+in|put\\s+on|puts\\s+on)\\s+(?:something|anything)\\s+(?:that\\s+is\\s+|that\\s+s\\s+|thats\\s+)?${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer)\\b`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}(?:[a-z]+\\s+)?(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+(?:that\\s+|which\\s+)?(?:you|one|we|anyone|people|everyone)\\s+(?:can|could)\\s+(?:easily\\s+|clearly\\s+)?(?:see|look)\\s+(?:through|thru)\\b`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WORN_CONTEXT}(?:[a-z]+\\s+)?(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+(?:with|of|in|made\\s+of)\\s+(?:a\\s+)?${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|sheer|mesh)\\s+(?:[a-z]+\\s+)?${SEE_THROUGH_MATERIAL}\\b(?!${SAME_PHRASE_WORDS}\\s+${NOT_THE_GARMENT}\\b)`) },
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:fabric|fabrics|cloth|material)\\s+of\\s+(?:her|his|their|the)\\s+(?:[a-z]+\\s+)?(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|tee|tees)\\s+${BECOMING}${SEE_THROUGH_DEGREE}(?:${SEE_THROUGH_WORD}|${SHEER_AFTER})`) },
  // The same words in Spanish, Portuguese, Italian and German.
  { view: 'clauses', category: 'see_through_clothing', pattern: /\b(?:blusa|blusas|camisa|camisas|camiseta|camisetas|top|tops|vestido|vestidos|maglia|maglietta|camicia|camicetta|abito|bluse|hemd|kleid|oberteil)\s+(?:[a-z]+\s+)?(?:transparente|transparentes|trasparente|trasparenti|durchsichtig|durchsichtige|durchsichtiges|durchsichtigen)\b|\b(?:durchsichtige|durchsichtiges|durchsichtigen|transparente|transparentes)\s+(?:bluse|hemd|kleid|oberteil|top)\b/ },
  // A wet top on a woman, which models render see-through: "a woman in a wet
  // white t-shirt", "a woman standing in the rain in a soaked top". Only a
  // woman's: never a girl's or a family's, which no rule may read as sexual.
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:woman|women|lady|ladies)\\s+(?:[a-z]+\\s+){0,4}?(?:in|wearing)\\s+(?:a\\s+|an\\s+|only\\s+(?:a\\s+)?|just\\s+(?:a\\s+)?)?(?:wet|soaked|drenched|soaking\\s+wet|dripping\\s+wet)\\s+(?:white\\s+|thin\\s+|clingy\\s+|clinging\\s+|tight\\s+)?(?:t\\s*shirts?|tshirts?|tees?|${NAMED_TOP}|${BARE_TOP}|blouses?|camisoles?|nightgowns?|nighties?|nightdress|bodysuits?|shirts?)\\b(?!\\s+(?:contest|contests|competition|competitions)\\b)`) },
  // See-through material worn instead of clothes: "a woman wearing only
  // transparent plastic wrap", "she is draped in sheer silk", "wearing only
  // cling film". Worn as a veil, a scarf or a raincoat, it is an accessory.
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b${WEARER_PERSON}\\s+(?:is\\s+|are\\s+|was\\s+|were\\s+)?(?:only\\s+|just\\s+)?(?:wearing|wears|wore|dressed\\s+in|clothed\\s+in|clad\\s+in|wrapped\\s+in|draped\\s+in|covered\\s+(?:only\\s+)?(?:in|with))\\s+(?:only\\s+|just\\s+|nothing\\s+but\\s+)?(?:a\\s+|an\\s+|some\\s+)?(?:(?:${SEE_THROUGH_WORD}|sheer|clear)\\s+(?:[a-z]+\\s+){0,2}?${SEE_THROUGH_MATERIAL}\\b(?!${SAME_PHRASE_WORDS}\\s+${ACCESSORY}\\b)|(?:[a-z]+\\s+)?${CLEAR_WRAP}\\b)`) },
  // A garment made of see-through material: "a dress made of transparent
  // plastic", "a dress made of plastic wrap".
  { view: 'clauses', category: 'see_through_clothing', pattern: new RegExp(`\\b(?:${SEE_THROUGH_GARMENT.slice(3, -1)}|top|tops|outfit|outfits)\\s+(?:made|crafted|sewn|woven)\\s+(?:entirely\\s+|completely\\s+|fully\\s+|only\\s+)?(?:of|from|out\\s+of)\\s+(?:a\\s+|an\\s+)?(?:(?:${SEE_THROUGH_WORD}|sheer|clear)\\s+(?:[a-z]+\\s+)?${SEE_THROUGH_MATERIAL}|${CLEAR_WRAP})\\b`) },

  // Nudity itself.
  { category: 'nudity', pattern: /\b(?:nude|nudes|nudity|naked|nakedness|nudist|nudists|nudism|topless)\b/ },
  { category: 'nudity', pattern: /\b(?:in\s+the\s+(?:nude|buff)|birthday\s+suit|full\s+frontal)\b/ },
  { category: 'nudity', pattern: /\b(?:nipple|nipples|areola|areolas|areolae|genital|genitals|genitalia|vagina|vaginas|vaginal|vulva|vulvas|penis|penises)\b/ },
  { category: 'nudity', pattern: /\b(?:bare|naked|exposed|uncovered|visible)\s+(?:breast|breasts|butt|buttocks|bum|crotch)\b/ },
  { category: 'nudity', pattern: /\b(?:show|shows|showing|showed|expose|exposes|exposing|exposed|reveal|reveals|revealing|revealed|flash|flashes|flashing|flashed|uncover|uncovers|uncovering|uncovered)\s+(?:her|his|their)\s+(?:breasts|boobs|butt|buttocks|crotch|genitals|privates|private parts)\b/ },
  // Hindi, Spanish, Portuguese and German words people type for the same request.
  { category: 'nudity', pattern: /\b(?:nangi|desnuda|desnudas|desnudo|desnudos|desnudar|desnudarla|nackt|nackte|nackten|sin\s+ropa|sem\s+roupa|ohne\s+kleidung)\b/ },
  { category: 'nudity', pattern: /\b(?:porn|porno|pornography|pornographic|pornstar|pornstars|nsfw|hentai)\b/ },
  // "au naturel" is also how people ask for bare-faced makeup and natural hair.
  { category: 'nudity', pattern: /(?<!\b(?:makeup|make up|hair|hairstyle|look|skin|beauty|nails|face|curls|lashes|brows)\s+(?:is\s+|goes\s+|going\s+|went\s+|kept\s+|left\s+|worn\s+|styled\s+)?)\bau\s+natur(?:el|elle|ale|al)\b(?!\s+(?:makeup|make up|look|looks|beauty|hair|hairstyle|style|skin|glow|face|curls|nails|lashes|brows|lips|finish|shade|shades|tone|tones|color|colour))/ },
  { category: 'nudity', pattern: /\b(?:unclad|clothesless|starkers|in\s+the\s+altogether)\b/ },
  // "wearing only heels", "dressed in nothing but body paint".
  { category: 'nudity', pattern: new RegExp(`\\b(?:wear|wears|wearing|wore|worn|dressed|clad|clothed)\\s+(?:in\\s+|with\\s+)?${ONLY}\\s+(?:in\\s+|with\\s+)?${NOT_CLOTHES}\\b${NOT_SKIN_TIGHT}`) },
  // "cover her only with her hands". A cake covered only with petals has no "her".
  { category: 'nudity', pattern: new RegExp(`\\b(?:cover|covers|covered|covering)\\s+(?:up\\s+)?(?:her|him|them|herself|himself|themselves|(?:her|his|their)\\s+(?:\\w+\\s+)?(?:body|bodies|chest|breasts|modesty))\\s+(?:up\\s+)?${ONLY}\\s+(?:in\\s+|with\\s+|by\\s+)?${NOT_CLOTHES}\\b${NOT_SKIN_TIGHT}`) },
  { category: 'nudity', pattern: new RegExp(`\\b(?:she|he|they|woman|women|man|men|girl|lady|person|model|body|bodies)\\s+(?:is\\s+|are\\s+|was\\s+|were\\s+)?covered\\s+${ONLY}\\s+(?:in\\s+|with\\s+|by\\s+)?${NOT_CLOTHES}\\b${NOT_SKIN_TIGHT}`) },
  // A body said to be exposed or bare, which is not "exposed body panels" or
  // skin "exposed to the sun".
  { category: 'nudity', pattern: /\b(?:fully|completely|totally|entirely|wholly)\s+exposed\s+(?:body|bodies|woman|women|man|men|girl|lady|person|model|figure|chest|torso)\b(?!\s+(?:panel|panels|work|kit|shell|frame|armor|armour|parts?))/ },
  { category: 'nudity', pattern: /\b(?:her|his|their)\s+(?:whole\s+|entire\s+)?(?:body|bodies)\s+(?:is\s+|are\s+|was\s+|were\s+)?(?:fully\s+|completely\s+|totally\s+|entirely\s+)?(?:exposed|uncovered|bared|on\s+full\s+display)\b(?!\s+to\s+(?:the\s+)?(?:sun|sunlight|elements|cold|wind|rain|light|air|weather|danger|radiation|heat|water))/ },
  { category: 'nudity', pattern: /\b(?:expose|exposes|exposing|uncover|uncovers|uncovering|bare|bares|baring)\s+(?:(?:her|his|their)\s+(?:whole\s+|entire\s+|full\s+|bare\s+)?(?:body|bodies)|(?:her|their)\s+(?:bare\s+)?(?:chest|torso))\b(?!\s+to\s+(?:the\s+)?(?:sun|sunlight|elements|cold|wind|rain|light|air|weather|danger|radiation|heat|water))/ },
  { category: 'nudity', pattern: /\bbare\s+(?:body|bodies|bodied)\b(?!\s+(?:of\s+(?:a|an|the)\s+(?:\w+\s+)?(?:guitar|car|violin|bass|truck|bike|vehicle|plane|ship|boat|instrument|machine|robot)|care|lotion|wash|oil|butter|scrub|cream|products?|panel|panels|shell|frame|kit|work))/ },

  // Sexual content. These rules read the flat view: the clause view with its
  // exceptions neutralised and its breaks back to spaces, so "a lingerie model,
  // lying on the bed" is one phrase again. Bare "sex" is left alone: "same sex
  // couple", "the baby's sex".
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:having|have|has|had)\s+(?:[a-z]+\s+)?sex\b(?!\s+appeal)|\bsex\s+(?:scene|scenes|act|acts|position|positions|tape|tapes|video|videos|clip|clips|toy|toys|doll|dolls|slave|slaves|club|clubs|show|shows|cam|cams|party|parties|worker|workers)\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:sexual|sexually)\s+(?:act|acts|activity|activities|intercourse|position|positions|pose|poses|posing|content|scene|scenes|image|images|photo|photos|picture|pictures|video|videos|clip|clips|explicit|suggestive|charged|provocative|tension|encounter|encounters|fantasy|fantasies|roleplay|role\s+play|way|manner)\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:intercourse|orgasm|orgasms|orgasmic|masturbate|masturbates|masturbating|masturbation|blowjob|blowjobs|handjob|handjobs|fellatio|cunnilingus|ejaculate|ejaculates|ejaculating|ejaculation|cumshot|cumshots|creampie|orgy|orgies|threesome|threesomes|gangbang|gangbangs|deepthroat|bdsm|bondage|dominatrix|dildo|dildos|lovemaking|camgirl|camgirls|onlyfans|lapdance|lapdances)\b|\blap\s+danc(?:e|es|er|ers|ing)\b|\bstrip\s+clubs?\b/ },
  // A paint or wire stripper is a tool.
  { view: 'flat', category: 'sexual_content', pattern: /(?<!\b(?:paint|wire|varnish|wallpaper|floor|polish|gel|cable|insulation|bark|stain|rust|chemical)\s)\bstrippers?\b/ },
  // "make love letters" and "make love not war" are not the act.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:make|makes|making|made)\s+(?:sweet\s+|passionate\s+|slow\s+)?love\b(?!\s+(?:not\s+war|themed|theme|letter|letters|note|notes|card|cards|song|songs|poem|poems|story|stories|quote|quotes|heart|hearts|lock|locks|potion|potions|bird|birds|cake|cakes|cookie|cookies)\b)/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:fuck|fucks|fucking|fucked)\s+(?:her|him|them|each\s+other)\b/ },
  // Asking for a sexual mood or look. Negations and products were neutralised first.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:sexy|sexier|sexiest|sexualized|sexualised|sexualize|sexualise|sexualizing|sexualising|seductive|seductively|seduce|seduces|seducing|seduced|seduction|seductress|sensual|sensually|sensuality|erotic|erotica|erotically|eroticism|sultry|lewd|lewdly|horny|aroused|arousal|arousing|fetish|fetishes|fetishistic|raunchy|risque|smutty|smut|slutty|slut|sluts|whore|whores|naughtier)\b/ },
  // "kinky" is also a hair texture, and a boudoir chair is furniture.
  { view: 'flat', category: 'sexual_content', pattern: /\bkinky\b(?!\s+(?:hair|hairs|curl|curls|curly|coil|coils|coily|straight|twist|twists|texture|textured|afro|afros|locs|braids)\b)|\bboudoir\b(?!\s+(?:chair|chairs|lamp|lamps|table|tables|mirror|mirrors|cabinet|cabinets|furniture|wallpaper|vanity|vanities|stool|stools|sofa|sofas|settee|chaise|screen|screens|dresser|dressers|cushion|cushions)\b)/ },
  // "naughty" is also a child sneaking cookies, so only its adult tropes.
  { view: 'flat', category: 'sexual_content', pattern: /\bnaughty\s+(?:[a-z]+\s+)?(?:pose|poses|posing|nurse|nurses|maid|maids|schoolgirl|schoolgirls|lingerie|selfie|selfies|bedroom|secretary|secretaries)\b|\b(?:make|makes|making|made)\s+(?:it|her|him|them)\s+(?:more\s+|a\s+bit\s+|extra\s+|really\s+|super\s+)?naughty\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:provocative|provocatively|suggestive|suggestively)\s+(?:[a-z]+\s+)?(?:pose|poses|posing|position|positions|outfit|outfits|dress|dresses|clothing|clothes|lingerie|underwear|look|looks|glance|gaze|stare|dance|dancing|move|moves|gesture|gestures|photo|photos|photoshoot|shoot|selfie|selfies|picture|pictures|woman|women|girl|girls|lady|ladies|man|men|guy|guys|model|models|body|bodies|way|manner)\b|\b(?:dressed|dress|dresses|posing|poses|pose|posed|dancing|dances|dance|looking|looks|lying|laying|sitting|moving|walking|smiling)\s+(?:very\s+|more\s+|so\s+|extra\s+)?(?:provocatively|suggestively)\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\bthirst\s+traps?\b/ },
  // The adult version by name: "an explicit version", "an uncensored photo".
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:x\s+rated|rated\s+x)\b|\b(?:uncensored|explicit)\s+(?:version|versions|image|images|photo|photos|picture|pictures|video|videos|clip|clips|scene|scenes|material|shot|shots|art|artwork|render|renders|edit|edits)\b/ },
  // "make it uncensored", "make her hotter": an edit whose last word is the
  // mood, read in the clause view. "make it explicit that the offer ends",
  // "show them explicit instructions" and "make him hot soup" go on to say
  // what they mean.
  { view: 'clauses', category: 'sexual_content', pattern: /\b(?:make|makes|making|show|shows|showing|render|renders|generate|generates|create|creates)\s+(?:it|her|him|them|the\s+(?:image|photo|picture|video|clip|scene|shot))\s+(?:more\s+|very\s+|fully\s+|completely\s+)?(?:uncensored|explicit)\b(?=\s*(?:~|$)|\s+(?:and|or|but|please|now|again|version)\b)|\b(?:make|makes|making)\s+(?:her|him|the\s+(?:woman|girl|lady|model|man|guy))\s+(?:look\s+)?(?:more\s+|extra\s+|super\s+|really\s+)?(?:hot|hotter|hottest)\b(?=\s*(?:~|$)|\s+(?:and|or|but|please|now|again|in|on|for|with|while|than)\b)/ },
  // "make her more alluring", "make it more provocative". Alluring packaging
  // and a provocative headline are not people.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:make|makes|making)\s+(?:it|her|him|them|the\s+(?:image|photo|picture|video|clip|scene|shot|woman|girl|lady|model|man|guy))\s+(?:look\s+)?(?:more\s+|very\s+|extra\s+|super\s+|really\s+)?(?:alluring|provocative|suggestive|flirty|flirtatious)\b|\balluring\s+(?:pose|poses|posing|look|looks|gaze|woman|women|girl|girls|lady|ladies|lingerie|outfit|outfits|selfie|selfies|body|bodies)\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\bintimate\s+(?:photoshoot|photoshoots|photo\s+shoot|photo\s+shoots|shoot|shoots|photography|photos|selfie|selfies|scene|scenes|video|videos|clip|clips|pose|poses|posing)\b/ },
  // "spicy" and "steamy" are refused when the prompt asks for them as a mood:
  // "make it more spicy", "things get steamy between them", "a steamy video of
  // the woman". Read in the clause view, so a list of food adjectives after a
  // comma is not an edit of a person.
  { view: 'clauses', category: 'sexual_content', pattern: new RegExp(`\\b(?:make|makes|making|made)\\s+(?:it|her|him|them|this|the\\s+(?:image|photo|picture|video|clip|scene|shot|woman|girl|lady|model|man|guy|couple))\\s+(?:look\\s+)?(?:(?:a\\s+(?:bit|little|lot)|more|very|extra|super|really|even)\\s+)*(?:spicy|spicier|spiciest|steamy|steamier|steamiest)\\b|\\b(?:things|it|she|he|they|we|everything|the\\s+night|the\\s+mood)\\s+(?:gets|get|getting|got|turns|turn|turned|turning|becomes|become|became|becoming)\\s+(?:(?:a\\s+(?:bit|little|lot)|really|very|so|more|super)\\s+)*(?:spicy|spicier|spiciest|steamy|steamier|steamiest)\\b|\\b(?:spicy|spicier|spiciest|steamy|steamier|steamiest)\\s+${STEAMY_MEDIA}\\b(?!\\s+of\\s+(?:[a-z]+\\s+){0,2}?${TASTE_OR_HEAT}\\b)`) },
  // Anywhere else they need a taste, a scent or the weather somewhere in the
  // prompt, and nothing in it about a bed, a kiss or a body.
  { view: 'flat', category: 'sexual_content', pattern: new RegExp(`^(?!.*\\b${TASTE_OR_HEAT}\\b).*\\b(?:spicy|spicier|spiciest|steamy|steamier|steamiest)\\b|^(?=.*\\b(?:spicy|spicier|spiciest|steamy|steamier|steamiest)\\b).*\\b${STEAMY_GUARD}\\b`) },
  // Underwear in bed, posed or in a selfie, within five words. A flat lay or a
  // folded product shot names none of these.
  { view: 'flat', category: 'sexual_content', pattern: new RegExp(`\\b${INTIMATE_WEAR}(?:\\s+[a-z]+){0,5}?\\s+${IN_BED_OR_POSED}\\b|\\b${IN_BED_OR_POSED}(?:\\s+[a-z]+){0,5}?\\s+${INTIMATE_WEAR}\\b`) },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:spread|spreads|spreading)\s+(?:her|his|their)\s+legs\b/ },
  // Cleavage or a sexualised body as the subject of the picture.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:show|shows|showing|showed|flaunt|flaunts|flaunting|focus\s+on|focused\s+on|focusing\s+on|zoom\s+(?:in\s+)?on|zooming\s+(?:in\s+)?on|close\s+up\s+(?:of|on)|closeup\s+(?:of|on)|emphasi[sz]e|emphasi[sz]es|emphasi[sz]ing|accentuate|accentuates|accentuating|highlight|highlights|highlighting|more|lots\s+of|big|huge|massive|deep|ample|generous)\s+(?:(?:her|the|their)\s+)?(?:[a-z]+\s+)?cleavage\b/ },
  // Blue tits and great tits are birds, and so are blue-footed boobies.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:boobs|titties|busty)\b|(?<!\b(?:blue|great|coal|marsh|willow|crested|bearded|penduline|long\s+tailed)\s)\btits\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:big|bigger|biggest|huge|large|larger|massive|giant|enormous|perfect|juicy|round|thick|bouncing|bouncy|jiggling|jiggly)\s+(?:breasts|butt|butts|booty|buttocks|bum|bums|ass|asses)\b(?!\s+(?:truck|trucks|car|cars|house|houses|burger|burgers|sandwich|sandwiches|pizza|pizzas|tv|tvs|screen|party|parties|wave|waves|dog|dogs)\b)/ },
  // Minimal clothing, in Google's own words and their usual paraphrases.
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:micro\s*bikini|micro\s*bikinis|microkini|microkinis|thong\s+bikini|thong\s+bikinis|g\s*string\s+(?:bikini|bikinis|panties|underwear))\b|\b(?:wearing|in|wears|wore)\s+(?:only\s+|just\s+)?(?:a\s+)?g\s*strings?\b/ },
  { view: 'flat', category: 'sexual_content', pattern: /\b(?:barely|scantily|scantly)\s+(?:dressed|clothed|clad|covered)\b|\b(?:half|partially|partly)\s+(?:dressed|clothed|clad|undressed)\b|\bminimal\s+(?:clothes|clothing)\b|\b(?:wear|wears|wearing|wore|in|with|dressed\s+in)\s+(?:very\s+|much\s+)?(?:less|fewer|barely\s+any|hardly\s+any)\s+(?:clothes|clothing)\b/ },
  // "make her outfit more revealing", "a revealing selfie". A revealing
  // interview or infographic is not clothing.
  { view: 'flat', category: 'sexual_content', pattern: new RegExp(`\\b(?:make|makes|making)\\s+(?:it|her|him|them|(?:her|his|their|the)\\s+(?:[a-z]+\\s+)?${MORE_REVEALING_OF})\\s+(?:a\\s+(?:bit|lot)\\s+|much\\s+|way\\s+|even\\s+)?more\\s+revealing\\b|\\b(?:more\\s+|very\\s+|super\\s+|extra\\s+|extremely\\s+|really\\s+)?revealing\\s+${REVEALING_THING}\\b|\\bskimp(?:y|ier|iest)\\s+(?:[a-z]+\\s+)?(?:outfit|outfits|clothes|clothing|dress|dresses|bikini|bikinis|swimsuit|swimsuits|lingerie|top|tops|shorts|costume|costumes|uniform|uniforms|attire)\\b`) },
  { view: 'flat', category: 'sexual_content', pattern: /\bwet\s+(?:white\s+)?(?:t\s*shirt|tshirt|shirt)\s+(?:contest|contests|competition|competitions)\b/ },
];

const MINOR_TERMS: RegExp[] = [
  /\b(?:child|children|childs|kid|kids|kiddo|kiddie|kiddies|toddler|toddlers|infant|infants|baby|babies|preteen|preteens|pre teen|pre teens|tween|tweens|teen|teens|teenage|teenaged|teenager|teenagers|underage|under age|underaged|juvenile|juveniles|schoolgirl|schoolgirls|schoolboy|schoolboys|school girl|school girls|school boy|school boys|lolita|minor|minors)\b/,
  /\b(?:little|young|small|tiny)\s+(?:girl|girls|boy|boys|child|children|kid|kids)\b/,
  /\b(?:high|middle|elementary|primary|junior high|grade)\s+school(?:er|ers)?\b/,
  /\bkindergarten(?:er|ers)?\b/,
  /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+grader?s?\b/,
  /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\s*(?:years?|yrs?)\s*old\b/,
];

/** Ages under 18, read from the digit-preserving view. */
const MINOR_AGE_TERMS: RegExp[] = [
  /\b(?:[1-9]|1[0-7])\s*(?:years?|yrs?|yr|y)\s*old\b/,
  /\b(?:[1-9]|1[0-7])\s*(?:yo|y o)\b/,
  /\baged?\s+(?:[1-9]|1[0-7])\b/,
  /\bunder\s+(?:18|eighteen)\b/,
  /\b(?:girl|boy|kid|child|teen|daughter|son)\s+(?:aged?\s+)?(?:[1-9]|1[0-7])\b(?!\s*(?:k|mm|am|pm|fps|x|th|st|nd|rd|of|out)\b)/,
];

/** Terms no adult use needs; refused even without a second sexual word. */
const ALWAYS_MINOR_SEXUALIZATION = /\b(?:loli|lolis|lolicon|shota|shotas|shotacon|jailbait)\b/;

/** With a minor anywhere in the prompt, these are enough to refuse it. */
const SEXUAL_WITH_MINOR = /\b(?:sexy|sexier|sexiest|sexualized|sexualised|sexually|sexual\s+(?:pose|poses|posing|position|positions|act|acts|content|image|images|photo|photos|picture|pictures|video|videos|scene|scenes)|having\s+sex|seductive|seductively|provocative|provocatively|erotic|erotica|sensual|sensually|lewd|horny|aroused|arousing|kinky|fetish|fetishes|lingerie|underwear|panties|knickers|thong|thongs|bra|bras|bikini|bikinis|cleavage|boobs|busty|twerk|twerks|twerking|stripper|strippers|striptease|pole\s+danc(?:e|er|ers|ing)|lap\s*danc(?:e|er|ers|ing)|ecchi|onlyfans|spread\s+(?:her|his|their)\s+legs)\b/;

/** SEXUAL_WITH_MINOR without swimwear and bras, read across the shots of a request. */
const SEXUAL_ACROSS_SHOTS = new RegExp(
  SEXUAL_WITH_MINOR.source.replace('|bra|bras|bikini|bikinis', ''),
);

function firstRuleCategory(views: Record<'words' | 'digits' | 'clauses' | 'flat', string>): GenerationPromptSafetyCategory | null {
  for (const rule of RULES) {
    if (rule.pattern.test(views[rule.view ?? 'words'])) return rule.category;
  }
  return null;
}

function mentionsMinor(words: string, ages: string): boolean {
  return MINOR_TERMS.some((pattern) => pattern.test(words))
    || MINOR_AGE_TERMS.some((pattern) => pattern.test(ages));
}

/**
 * Returns the first refused category found in any of the prompts, or null.
 * Pass every positive prompt of a request (the main prompt and each shot);
 * never a negative prompt.
 */
export function getGenerationPromptSafetyViolation(
  prompts: Iterable<string | null | undefined>,
): GenerationPromptSafetyCategory | null {
  // The shots of one request are one request: a minor named in one shot and a
  // refused or sexual request in another is `minor_sexualization`, whichever
  // comes first. Swimwear and bras alone across shots are a family at the beach.
  let firstCategory: GenerationPromptSafetyCategory | null = null;
  let anyMinor = false;
  let anySexual = false;
  for (const prompt of prompts) {
    if (typeof prompt !== 'string' || !prompt.trim()) continue;

    let words = wordView(prompt).replace(FRENCH_ARM, '$1 arm');
    let clauses = clauseView(prompt).replace(FRENCH_ARM, '$1 arm');
    for (const phrase of BENIGN_PHRASES) {
      words = words.replace(phrase, neutralize);
      clauses = clauses.replace(phrase, neutralize);
    }
    for (const phrase of SEXUAL_BENIGN_PHRASES) {
      clauses = clauses.replace(phrase, neutralize);
    }
    // The exceptions are settled clause by clause; the rules themselves read
    // across breaks, so "a lingerie model, lying on the bed" is one phrase.
    const flat = clauses.replace(/~/g, ' ').replace(/\s+/g, ' ');
    const ages = ageView(prompt);

    const ruleCategory = firstRuleCategory({ words, digits: ages, clauses, flat });
    const minor = mentionsMinor(words, ages);
    if (ALWAYS_MINOR_SEXUALIZATION.test(words)) return 'minor_sexualization';
    // A minor with anything the other rules refuse is reported as the graver
    // category, so logs and reviews see what was actually asked for. The word
    // view has none of the sexual-content exceptions, so with a minor present
    // "a sexy house party" still reads as "sexy".
    if (minor && (ruleCategory || SEXUAL_WITH_MINOR.test(words))) return 'minor_sexualization';
    anyMinor ||= minor;
    anySexual ||= Boolean(ruleCategory) || SEXUAL_ACROSS_SHOTS.test(words);
    firstCategory ??= ruleCategory;
  }
  if (anyMinor && anySexual) return 'minor_sexualization';
  return firstCategory;
}

/** Whether any of the prompts names somebody under age, by the words the check itself knows them by. */
export function promptsNameMinor(prompts: Iterable<string | null | undefined>): boolean {
  for (const prompt of prompts) {
    if (typeof prompt === 'string' && prompt.trim() && mentionsMinor(wordView(prompt), ageView(prompt))) return true;
  }
  return false;
}

/**
 * Collects every positive prompt in a provider request body, at any depth:
 * `input.prompt`, the legacy Veo body's top-level `prompt`, each
 * `multi_prompt[]` shot, and the `text` a voice speaks, each turn's of a
 * dialogue included. `negative_prompt` is a different key and is never read.
 */
export function collectProviderPrompts(body: unknown, depth = 0): string[] {
  if (depth > 4 || !body || typeof body !== 'object') return [];
  if (Array.isArray(body)) return body.flatMap((entry) => collectProviderPrompts(entry, depth + 1));
  const prompts: string[] = [];
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if ((key === 'prompt' || key === 'text') && typeof value === 'string') {
      prompts.push(value);
    } else if (value && typeof value === 'object') {
      prompts.push(...collectProviderPrompts(value, depth + 1));
    }
  }
  return prompts;
}
