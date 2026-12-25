/**
 * Light, sound and looks as the assistant is told of them (layout-op-groups.ts): most messages need
 * none of the three.
 *
 * "Look" is not among the words: "make her look at Ben" is about a head. Nor is one that is a
 * common word of another language ("son" is a sound and "his"), or a person's name ("Luci").
 */

/* Each list: Spanish, Portuguese, French, German, Italian, Indonesian, Turkish and Hindi in Latin letters; then other scripts. */
const LIGHT_ABROAD = [
  'luz', 'luces', 'lámpara', 'ilumin', 'sombra', 'oscur', 'lâmpada', 'escur', 'lumière', 'éclair', 'soleil', 'ombre', 'licht', 'leucht', 'beleucht', 'sonne', 'schatten', 'dunkel', 'heller', 'luce(?!\\p{L})', 'luci(?!\\p{L})', 'illumin', 'il sole', 'dal sole', 'ombra', 'buio',
  'cahaya', 'lampu', 'matahari', 'bayangan', 'gelap', 'terang', 'ışık', 'ışığ', 'lamba', 'güneş', 'gölge', 'karanl', 'aydınl', 'batti', 'andhera',
  'रोशनी', 'रौशनी', 'लाइट', 'बत्ती', 'लैंप', 'धूप', 'सूरज', 'छाया', 'अंधेर', 'अँधेर', 'വെളിച്ച', 'ലൈറ്റ്', 'വിളക്ക്', 'നിഴൽ', 'ഇരുട്ട', 'வெளிச்ச', 'விளக்கு', 'நிழல்', 'இருட்ட', 'ضوء', 'إضاءة', 'اضاءة', 'مصباح', 'شمس', 'ظلام', 'ظلال',
  'свет(?!оф)', 'ламп', 'фонар', 'солнц', 'тень', 'тени', 'темн', '光', '照明', 'ライト', 'ランプ', '太陽', '(?<!撮)影', '暗', '明る', '灯', '燈', '阳', '陽', '亮', '빛', '조명', '램프', '그림자', '어둡', '어두', '밝',
];
const SOUND_ABROAD = [
  'dice(?!\\p{L})', 'dicen', 'diga', 'habla', 'grita', 'susurr', 'frase', 'diálogo', 'voz', 'sonido', 'ruido', 'músic', 'canción', 'diz(?!\\p{L})', 'dizem', 'fala', 'sussurr', 'som(?!\\p{L})', 'barulho', 'dit(?!\\p{L})', 'dise(?:nt)?(?!\\p{L})', 'dire(?!\\p{L})', 'parle', 'chuchot', 'réplique', 'voix', 'bruit', 'musiqu', 'chanson',
  'sagt', 'sagen', 'spricht', 'sprechen', 'schreit', 'flüster', 'stimme', 'geräusch', 'klang', 'musik', 'dicono', 'parla', 'grida', 'battuta', 'dialogo', 'voce', 'suono', 'suoni', 'rumore', 'canzone',
  'berkata', 'bilang', 'bicara', 'berbicara', 'teriak', 'berteriak', 'berbisik', 'suara', 'bunyi', 'lagu(?!\\p{L})', 'diyor', 'söyl', 'konuş', 'bağır', 'fısılda', 'diyalog', 'sesi(?!\\p{L})', 'müzik', 'şarkı', 'bolta', 'bolti', 'bole(?!\\p{L})', 'kehta', 'kehti', 'awaaz', 'aawaz', 'gaana',
  'बोल', 'कहता', 'कहती', 'कहे', 'चिल्ला', 'फुसफुसा', 'संवाद', 'आवाज', 'संगीत', 'गाना', 'പറയ', 'പറഞ്ഞ', 'സംസാരി', 'ശബ്ദ', 'സംഗീത', 'പാട്ട്', 'சொல்', 'பேசு', 'சத்த', 'ஒலி', 'இசை', 'பாடல்', 'يقول', 'تقول', 'يتكلم', 'تتكلم', 'يصرخ', 'تصرخ', 'يهمس', 'تهمس', 'حوار', 'صوت', 'موسيقى', 'أغنية',
  'говор', 'скаж', 'сказал', 'крич', 'шеп', 'шёп', 'диалог', 'реплик', 'голос', 'звук', 'шум', 'музык', 'песн', '言う', '言っ', '言わ', '話す', '話し', '叫', 'ささや', '囁', 'セリフ', '台詞', '声', '音', 'bgm', '说', '說', '喊', '低语', '低語', '台词', '对白', '對白', '对话', '對話', '聲', '歌', '말하', '말해', '외치', '외쳐', '속삭', '대사', '소리', '음악', '노래',
];
const LOOKS_ABROAD = [
  'viste', 'vestid', 'ropa', 'chaqueta', 'abrigo', 'uniforme', 'pelo(?!\\p{L})', 'cabello', 'roupa', 'casaco', 'jaqueta', 'cabelo', 'habill', 'vêt', 'manteau', 'veste', 'cheveux', 'trägt', 'kleid', 'mantel', 'jacke', 'anzug', 'haare', 'indossa', 'cappotto', 'giacca', 'capelli',
  'memakai', 'pakai', 'baju', 'jaket', 'rambut', 'seragam', 'giyiyor', 'giysi', 'giyin', 'elbise', 'ceket', 'saçı', 'saçlar', 'pehna', 'pehne', 'kapde',
  'पहन', 'कपड़', 'जैकेट', 'ധരി', 'വസ്ത്ര', 'ഉടുപ്പ്', 'அணிந்த', 'உடை', 'يرتدي', 'ترتدي', 'ملابس', 'معطف', 'одет', 'одежд', 'пальто', 'куртк', 'плать', 'волос', '服', '着て', '着せ', 'コート', 'ジャケット', '髪', '衣装', '穿着', '穿著', '穿上', '外套', '头发', '頭髮', '입고', '입은', '입혀', '옷', '코트', '재킷', '머리카락',
];

export const LAYOUT_DIRECTION_GROUP = {
  ops: {
    set_light: 'where the main light comes from, its height and colour, and up to four lamps',
    set_cues: 'lines people say, sounds and music, each at a time of the shot',
    set_look: 'in words, how someone or the place is to look in the finished video',
  },
  words: [
    'light', 'lights', 'lighting', 'lit', 'backlit', 'lamp*', 'lantern*', 'spotlight*', 'sun', 'sunlight', 'sunset', 'sunrise', 'moonlight', 'neon', 'glow*', 'shadow*', 'silhouette*', 'dark', 'darker', 'dim', 'bright*', 'mood*',
    'say', 'says', 'saying', 'speak*', 'talk*', 'shout*', 'whisper*', 'line', 'lines', 'dialogue', 'voice*', 'narrator', 'sound*', 'noise*', 'hear', 'heard', 'music', 'song*', 'silence',
    'wear*', 'dress*', 'outfit*', 'clothes', 'costume*', 'uniform*', 'coat*', 'jacket*', 'hair', 'appearance',
  ],
  abroad: [...LIGHT_ABROAD, ...SOUND_ABROAD, ...LOOKS_ABROAD],
  features: ['light', 'cues', 'look'],
} as const;
