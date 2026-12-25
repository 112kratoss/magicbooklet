/**
 * What the layout assistant is told of films, and of a camera shaken or in focus, only when a
 * message is about them: the two groups of layout-op-groups.ts, with their words and rules here.
 *
 * Only these modules' types are imported: the table imports the groups.
 */

import type { LayoutOpGroup } from './layout-op-groups';

/** How the shots of a layout and its films hang together: with the notes of set_film, create_shot and create_scene. */
const FILM_RULES = [
  'Shots and film: the shots of a scene are cameras on the same action, on the same clock. For another angle or a close-up use create_shot with copyCameraFrom and the durationS of the open shot, then aim its camera; it opens by itself. create_scene is another place with people of its own. FILMS has the films there are: send set_film the whole list, with the cuts that stay. Say in reply that a film plays from the strip under the timeline in Shoot. Its storyboard sheet is a button there, which no operation makes.',
] as const;

const FILM_WORDS = [
  'the film', 'a film', 'this film', 'one film', 'into film', 'films', 'movie*', 'trailer*', 'montage*', 'sequence*', 'storyboard*', 'story board*',
  'cut', 'cuts', 'cutting', 'intercut*', 'recut*', 'cutaway*', 'dissolve*', 'dissolving', 'crossfade*', 'cross-fade*', 'fade*', 'fading', 'transition*',
  'slow motion', 'slow-motion', 'slow-mo*', 'slowmo*', 'speed ramp*', 'bullet time', 'bullet-time', 'time lapse*', 'time-lapse*', 'timelapse*',
  'shots', 'new shot', 'another shot', 'other shot', 'second shot', 'third shot', 'next shot', 'first shot', 'last shot', 'extra shot', 'more shot', 'own shot', 'separate shot', 'reverse shot', 'insert shot', 'add a shot', 'make a shot', 'add a close-up', 'add a closeup', 'b-roll', 'multi-shot', 'multishot',
  'duplicate this shot', 'duplicate the shot', 'copy this shot', 'copy the shot', 'another angle', 'other angle', 'new angle', 'second angle', 'different angle', 'reverse angle', 'another camera', 'second camera', 'other camera', 'multicam*', 'multi-cam*',
  'scenes', 'new scene', 'another scene', 'other scene', 'second scene', 'next scene', 'add a scene',
] as const;

/* Spanish, Portuguese, French, German, Italian, Indonesian, Turkish; then other scripts. */
const FILM_ABROAD = [
  'montaj', 'montagem', 'montage', 'montaggio', 'película', 'pelicula', 'filme', 'un film', 'le film', 'il film', 'ein film', 'den film', 'einen film', 'sebuah film', 'bir film', 'corte', 'corta', 'couper', 'coupez', 'coupe (?:à|sur|au|vers)', 'raccord', 'schnitt', 'schneid', 'tagliare', 'taglia', 'taglio', 'potong', 'kurgu', 'kesme',
  'fundido', 'fundir', 'esmaec', 'fondu', 'dissolvenz', 'überblend', 'ausblend', 'einblend', 'cámara lenta', 'camara lenta', 'câmera lenta', 'camera lenta', 'ralenti', 'zeitlupe', 'rallentatore', 'gerak lambat', 'ağır çekim',
  'otra toma', 'nueva toma', 'segunda toma', 'otro plano', 'nuevo plano', 'segundo plano', 'outra tomada', 'nova tomada', 'outro plano', 'novo plano', 'autre plan', 'nouveau plan', 'deuxième plan', 'neue einstellung', 'andere einstellung', 'zweite einstellung', 'altra inquadratura', 'nuova inquadratura', 'seconda inquadratura', 'shot baru', 'yeni çekim', 'ikinci çekim', 'otro ángulo', 'otro angulo', 'outro ângulo', 'outro angulo', 'autre angle', 'anderer winkel', 'anderen winkel', 'altro angolo', 'duplica (?:esta|la) toma', 'duplica este plano',
  'otra escena', 'nueva escena', 'outra cena', 'nova cena', 'autre scène', 'nouvelle scène', 'neue szene', 'andere szene', 'altra scena', 'nuova scena', 'adegan baru', 'adegan lain', 'yeni sahne', 'naya shot', 'doosra shot', 'dusra shot', 'naya scene',
  'फिल्म', 'फ़िल्म', 'नया शॉट', 'दूसरा शॉट', 'नया सीन', 'दूसरा सीन', 'स्लो मोशन', 'കട്ട് ചെയ്', 'പുതിയ ഷോട്ട്', 'മറ്റൊരു ഷോട്ട്', 'സ്ലോ മോഷൻ', 'സിനിമ', 'புதிய ஷாட்', 'ஸ்லோ மோஷன்', 'فيلم', 'مونتاج', 'لقطة جديدة', 'لقطة أخرى', 'لقطة ثانية', 'مشهد جديد', 'مشهد آخر', 'حركة بطيئة', 'تصوير بطيء',
  'монтаж', 'склей', 'фильм', 'замедленн', 'затемнени', 'наплыв', 'новый кадр', 'другой кадр', 'второй кадр', 'новый план', 'другой план', 'новую сцену', 'новая сцена', 'другую сцену', '編集', '別のショット', '新しいショット', '別のカット', 'カット割', 'スローモーション', 'ディゾルブ', 'フェード', '別のアングル', '新しいシーン', '別のシーン', '映画',
  '剪辑', '剪輯', '切到', '切换到', '新镜头', '新鏡頭', '另一个镜头', '另一個鏡頭', '第二个镜头', '慢动作', '慢動作', '慢镜头', '淡入', '淡出', '叠化', '新场景', '另一个场景', '影片', '편집', '새 샷', '다른 샷', '컷', '슬로우 모션', '슬로모션', '페이드', '디졸브', '새 장면', '다른 장면', '다른 앵글',
] as const;

/** Said with the notes of set_camera_shakes and set_focus. */
const SHAKE_AND_FOCUS_RULES = [
  '"Focus on June" nearly always means frame her (frame_subject): set_focus is only for who is sharp. To shake on a blow, give the shake the second of that blow.',
] as const;

const SHAKE_AND_FOCUS_WORDS = [
  'shake*', 'shaking', 'shook', 'shaky', 'jolt*', 'rumbl*', 'trembl*', 'tremor*', 'quake*', 'earthquake*', 'judder*', 'vibrat*', 'impact*',
  'focus*', 'refocus*', 'out-of-focus', 'blur*', 'bokeh', 'depth of field',
] as const;

const SHAKE_AND_FOCUS_ABROAD = [
  'tiembl', 'tembl', 'sacud', 'vibr', 'tremer', 'treme(?!nd)', 'tremor', 'trembl', 'secou', 'wackel', 'ruckel', 'bebt', 'beben', 'erschütter', 'zitter', 'trema(?!t)', 'scoss', 'scuot', 'guncang', 'getar', 'goyang', 'salla', 'sarsıl', 'titre',
  'enfoqu', 'enfoc', 'desenfo', 'desfoc', 'foco', 'focar', 'mise au point', 'flou(?!r)', 'fokus', 'unscharf', 'schärfe', 'scharfstell', 'a fuoco', 'sfoc', 'bulanık', 'odak',
  'हिल', 'काँप', 'कांप', 'फोकस', 'फ़ोकस', 'धुंधल', 'കുലുങ്ങ', 'കുലുക്ക', 'ഫോക്കസ്', 'அதிர', 'நடுங்க', 'ஃபோகஸ்', 'اهتز', 'يهتز', 'تهتز', 'التركيز', 'البؤرة', 'ضبابي', 'тряс', 'трясё', 'дрож', 'содрог', 'фокус', 'резкост', 'размыт',
  '揺れ', '揺ら', '震え', '振動', 'ピント', 'フォーカス', 'ぼか', '抖动', '抖動', '震动', '震動', '晃动', '晃動', '对焦', '對焦', '焦点', '焦點', '虚化', '모션 블러', '흔들', '진동', '초점', '포커스',
] as const;

export const LAYOUT_FILM_GROUP = {
  ops: {
    create_shot: 'one more shot of a scene: another angle on the same action',
    create_scene: 'another place, with people of its own',
    set_film: 'cut the shots into one film, in order, with slow motion, fades and dissolves',
  },
  lists: () => FILM_RULES,
  words: FILM_WORDS,
  abroad: FILM_ABROAD,
  features: ['film'],
} as const satisfies LayoutOpGroup;

export const LAYOUT_SHAKE_AND_FOCUS_GROUP = {
  ops: {
    set_camera_shakes: 'shake the camera at moments of the shot',
    set_focus: 'who is in focus, and when it goes to somebody else',
  },
  lists: () => SHAKE_AND_FOCUS_RULES,
  words: SHAKE_AND_FOCUS_WORDS,
  abroad: SHAKE_AND_FOCUS_ABROAD,
  features: ['cameraShakes', 'focus'],
} as const satisfies LayoutOpGroup;
