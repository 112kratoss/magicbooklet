import { describe, expect, it } from 'vitest';

import { cameraKeepingFacesAway, lookWithoutFace, marksWithoutFace, placeKeepingFacesAway, showsFaceOf, textKeepingFacesAway, viewWithoutCircling } from '@/lib/film-face-staging';

const cast = [{ screenName: 'THE HERON' }, { screenName: 'THE STRIPED MONK' }, { screenName: 'THE STRIPED MONK ELDER' }];
const away = ['THE STRIPED MONK'];
const told = (text: string) => textKeepingFacesAway(text, away, cast);

describe('a picture told in words', () => {
  it('turns whoever it is about, and leaves the other facing us', () => {
    for (const [written, kept] of [
      ['THE STRIPED MONK on the left third, front-on.', 'THE STRIPED MONK on the left third, THE STRIPED MONK with the back to the lens'],
      ['THE STRIPED MONK faces us in the rain, THE HERON behind the counter.', 'THE STRIPED MONK stands in the rain, THE HERON behind the counter, THE STRIPED MONK with the back to the lens'],
      ['THE STRIPED MONK by the door, THE HERON facing us.', 'THE STRIPED MONK by the door, THE HERON facing us, THE STRIPED MONK with the back to the lens'],
      ['Knee-height, front-on: THE HERON drives into THE STRIPED MONK.', 'Knee-height: THE HERON drives into THE STRIPED MONK, THE STRIPED MONK with the back to the lens'],
      ['An empty bridge in the rain.', 'An empty bridge in the rain.'],
    ]) expect(placeKeepingFacesAway(written, away, cast), written).toBe(kept);
  });
});

describe('a look with nothing of the face in it', () => {
  it('leaves out whole sentences about eyes and lines on the face, and keeps hair, body and clothes', () => {
    expect(lookWithoutFace(
      'Broad-shouldered, muscular and tall. Hair is black, short and jagged, spiking outward. Eyes are narrow, glaring and red. Thick dark lines rise over the forehead, a dark nose-bridge line, two curved lines under each eye, and short marks on the cheeks. Both arms are bare: a black ring on each shoulder, two thick bands around each upper arm. A black sash knots at the front.',
    )).toBe('Broad-shouldered, muscular and tall. Hair is black, short and jagged, spiking outward. Both arms are bare: a black ring on each shoulder, two thick bands around each upper arm. A black sash knots at the front.');
  });

  it('leaves out only the part of a sentence that is about the face, with nothing left hanging', () => {
    expect(lookWithoutFace('Lean and muscular, with a forward-tilting stance and a sharp, confident grin. His black hair is short; his eyes are narrow and dark, and dark markings cross his forehead and cheeks.'))
      .toBe('Lean and muscular, with a forward-tilting stance. His black hair is short.');
    expect(lookWithoutFace('A tall, grey-eyed woman in a straw hat.')).toBe('A tall woman in a straw hat.');
  });

  it('leaves no words behind that were said of the face alone', () => {
    expect(lookWithoutFace('Short white hair. Two narrow, slightly upturned, bright blue eyes, uncovered. Bare arms.')).toBe('Short white hair. Bare arms.');
    expect(lookWithoutFace('Vivid bright blue, wide eyes. Large bare hands.')).toBe('Large bare hands.');
    expect(lookWithoutFace('A bulky body, a shaggy pale mane and a distorted, snarling face.')).toBe('A bulky body, a shaggy pale mane.');
    expect(lookWithoutFace('Short black hair, grey eyes. Two swords, a calm face.')).toBe('Short black hair. Two swords.');
  });

  it('keeps the hair and the clothes that stand beside a word of the face', () => {
    expect(lookWithoutFace('Tall and lean, upright. Chin-length silver hair with a straight fringe. Narrow amber eyes. A long navy coat.'))
      .toBe('Tall and lean, upright. Chin-length silver hair with a straight fringe. A long navy coat.');
    expect(lookWithoutFace('Broad. A black coat with a laughing skull face on the back, white trousers. Bare feet.'))
      .toBe('Broad. A black coat with a laughing skull face on the back, white trousers. Bare feet.');
    expect(lookWithoutFace('A tall man with a scar across his cheek and long white hair in a black robe.')).toBe('A tall man with long white hair in a black robe.');
    expect(lookWithoutFace('Short black hair falls over one eye. A face framed by a red hood.')).toBe('Short black hair. A red hood.');
    expect(lookWithoutFace('Narrow face, broad shoulders and a black mask over the mouth.')).toBe('Broad shoulders and a black mask.');
    expect(marksWithoutFace('white hair over the forehead; skull face on the back of the coat; scar on the cheek')).toBe('white hair; skull face on the back of the coat');
  });

  it('never answers with nothing', () => {
    expect(lookWithoutFace('A grinning face.')).toBe('Seen from behind.');
  });

  it('does the same for marks', () => {
    expect(marksWithoutFace('jagged black hair; narrow red eyes; black forehead and nose lines; black rings on bare shoulders')).toBe('jagged black hair; black rings on bare shoulders');
    expect(marksWithoutFace('a grin')).toBe('');
  });
});

describe('what is done in a film that keeps a face away', () => {
  it('takes out an expression and keeps the move it stood beside, under the same name', () => {
    expect(told('THE STRIPED MONK grins and pushes the punch past the ear with the raised left forearm.')).toBe('THE STRIPED MONK pushes the punch past the ear with the raised left forearm.');
    expect(told('The pressure checks the leg and rocks THE STRIPED MONK back, face tightening.')).toBe('The pressure checks the leg and rocks THE STRIPED MONK back.');
    expect(told('THE STRIPED MONK crashes back amid the glass, one arm across the torso and a startled, dazed look on the face.')).toBe('THE STRIPED MONK crashes back amid the glass, one arm across the torso.');
  });

  it('keeps a blow to the face as a blow to the head', () => {
    expect(told("THE HERON's hook snaps into THE STRIPED MONK's lower jaw, then his knee drives up under the chin.")).toBe("THE HERON's hook snaps into THE STRIPED MONK's head, then his knee drives up under the head.");
  });

  it('leaves everybody else their face, and a longer name that holds this one', () => {
    for (const text of ['THE HERON smiles.', "THE STRIPED MONK ELDER's eyes widen.", "THE STRIPED MONK lunges, and THE HERON's eyes widen.", 'THE STRIPED MONK drops face-down.', 'THE STRIPED MONK faces THE HERON.']) {
      expect(told(text)).toBe(text);
    }
  });

  it('keeps every blow, however plainly it is told', () => {
    expect(told('THE HERON punches THE STRIPED MONK in the face.')).toBe('THE HERON punches THE STRIPED MONK in the head.');
    expect(told('THE HERON kicks THE STRIPED MONK in the jaw, sending THE STRIPED MONK through a wall.')).toBe('THE HERON kicks THE STRIPED MONK in the head, sending THE STRIPED MONK through a wall.');
    expect(told("THE STRIPED MONK's jaw snaps sideways from THE HERON's hook.")).toBe("THE STRIPED MONK's head snaps sideways from THE HERON's hook.");
    expect(told('THE STRIPED MONK grins through THE HERON\'s punch.')).toBe("THE STRIPED MONK turns through THE HERON's punch.");
    expect(told("THE HERON vanishes before THE STRIPED MONK's eyes.")).toBe('THE HERON vanishes in front of THE STRIPED MONK.');
  });

  it('leaves each move to whoever made it', () => {
    expect(told("THE STRIPED MONK smirks at THE HERON, who drives a knee into THE STRIPED MONK's ribs.")).toBe("THE STRIPED MONK leans toward THE HERON, who drives a knee into THE STRIPED MONK's ribs.");
    expect(told("THE STRIPED MONK glares at THE HERON, whose blade falls.")).toBe("THE STRIPED MONK turns to THE HERON, whose blade falls.");
    expect(told("THE HERON kicks low, THE STRIPED MONK's eyes widen, and he falls.")).toBe('THE HERON kicks low, and THE STRIPED MONK falls.');
    expect(told('THE STRIPED MONK grins, both hands rising.')).toBe('THE STRIPED MONK leans in, both hands rising.');
  });

  // An expression that is only struck out takes the fighter with it (the review of 2026-12-26).
  it('never loses a fighter, nor gives one what the other does', () => {
    for (const [written, kept] of [
      ["THE STRIPED MONK grins as THE HERON's fist misses, then slams an elbow into THE HERON's back.", "THE STRIPED MONK leans in as THE HERON's fist misses, then slams an elbow into THE HERON's back."],
      ["THE STRIPED MONK smirks at THE HERON, who grins back and drives a knee into THE STRIPED MONK's ribs.", "THE STRIPED MONK leans toward THE HERON, who grins back and drives a knee into THE STRIPED MONK's ribs."],
      ["THE HERON charges. THE STRIPED MONK's eyes widen. He is hit in the ribs and flies backwards.", 'THE HERON charges. THE STRIPED MONK tenses. He is hit in the ribs and flies backwards.'],
      ["THE STRIPED MONK grins. His fist crashes into THE HERON's guard.", "THE STRIPED MONK leans in. His fist crashes into THE HERON's guard."],
      ['THE HERON and THE STRIPED MONK glare at each other, then charge.', 'THE HERON and THE STRIPED MONK turn to each other, then charge.'],
      ['THE HERON charges THE STRIPED MONK, who smiles and catches the punch.', 'THE HERON charges THE STRIPED MONK, who catches the punch.'],
      ['THE STRIPED MONK glares down as his swing cuts empty air, then slams an elbow into THE HERON.', 'THE STRIPED MONK tenses as his swing cuts empty air, then slams an elbow into THE HERON.'],
      ["THE STRIPED MONK ducks as THE HERON's fist misses, grins and slams an elbow.", "THE STRIPED MONK ducks as THE HERON's fist misses, and THE STRIPED MONK slams an elbow."],
      ['With a cold snarl on his face THE STRIPED MONK leaps and kicks.', 'THE STRIPED MONK leaps and kicks.'],
      ["A grin splits THE STRIPED MONK's face as he swings.", 'THE STRIPED MONK swings.'],
      ["THE STRIPED MONK smirks at THE HERON and THE HERON's fist misses, then slams down.", "THE STRIPED MONK leans toward THE HERON and THE HERON's fist misses, then slams down."],
      ['THE STRIPED MONK grins and they trade five blows.', 'THE STRIPED MONK leans in and they trade five blows.'],
      ['THE STRIPED MONK, scowling; he catches the blade.', 'THE STRIPED MONK tenses; he catches the blade.'],
      ['THE STRIPED MONK, eyes wide, both hands rising, lunges.', 'THE STRIPED MONK, both hands rising, lunges.'],
      ['THE STRIPED MONK says what THE HERON is doing. His expression stays flat and resigned.', 'THE STRIPED MONK says what THE HERON is doing.'],
    ]) expect(told(written), written).toBe(kept);
    expect(textKeepingFacesAway('THE HERON and THE STRIPED MONK glare at each other, then charge.', ['THE HERON', 'THE STRIPED MONK'], cast))
      .toBe('THE HERON and THE STRIPED MONK turn to each other, then charge.');
  });

  it('keeps everybody and every blow, whatever a face does and however the sentence goes on', () => {
    const looks = [
      'THE COOK grins', 'THE COOK smirks at THE MONK', "THE COOK's eyes widen", "THE COOK's jaw tightens", 'THE COOK bares his teeth', "A grin splits THE COOK's face",
      'THE COOK lunges, eyes wide', 'THE COOK, scowling', "THE COOK's eyes snap open", "THE COOK's gaze cuts to the door", 'THE COOK wears a cold, thin smile', 'THE COOK lunges with a snarling grin',
      "Sweat runs down THE COOK's cheek", 'Teeth bared, THE COOK ducks', 'THE COOK glares down', 'THE COOK and THE MONK glare at each other', 'THE MONK hits THE COOK, who scowls',
      'THE MONK lunges, THE COOK smiling', "THE MONK drives a fist into THE COOK's jaw", 'THE COOK, his eyes narrowed', "THE COOK's face is calm and pale", 'With a snarl on his face THE COOK leaps', "Blood runs from THE COOK's mouth",
    ];
    const joints = [' and ', ', then ', ' as ', ', ', '. ', '; ', ', and '];
    const deeds = [
      ['drives a knee into the wall', 'drives a knee'], ["THE MONK's fist misses, then slams an elbow down", 'misses', 'slams an elbow'], ['he catches the blade', 'catches the blade'],
      ['his fist crashes into the guard', 'crashes into the guard'], ['THE MONK kicks low', 'kicks low'], ['both hands rise', 'hands rise'], ['they trade five blows', 'they trade five blows'], ['the wall cracks behind him', 'cracks behind him'],
    ];
    const pair = [{ screenName: 'THE COOK' }, { screenName: 'THE MONK' }];
    const wrong: string[] = [];
    // A look in the middle, one aimed at the other, and one with a deed told after it.
    const middles = ['eyes locked on THE MONK', 'grinning at THE MONK', 'gaze fixed on THE MONK', 'eyes wide', 'teeth bared', 'jaw set', 'a grin on his face', 'brow furrowed', 'glaring at THE MONK', 'with a grin'];
    const acts = ['charges and drives a shoulder into the wall', 'drives a knee into the wall', 'leaps over the rail', 'raises a hand'];
    const openings = ["THE COOK's eyes narrow", "THE COOK's jaw tightens", 'THE COOK grins', "THE COOK's eyes lock on THE MONK", 'THE COOK glares at THE MONK', "A grin crosses THE COOK's face", "THE COOK's face hardens"];
    const after = ['with one hand he catches the blade', 'with a roar he hurls the table', 'suddenly he is behind the table', 'in a flash his heel cracks the table', 'one arm sweeps the table aside', 'THE MONK steps back'];
    const longer = [
      ...middles.flatMap((look) => acts.flatMap((act) => [[`THE COOK, ${look}, ${act}.`, act], [`THE MONK falls. THE COOK turns, ${look}, and ${act}.`, act], [`${look.charAt(0).toUpperCase()}${look.slice(1)}, THE COOK ${act}.`, act], [`THE COOK lands in a crouch, ${look}. He ${act}.`, act]])),
      ...openings.flatMap((look) => after.flatMap((act) => [[`${look}, and ${act}.`, act], [`THE MONK ducks. ${look} and ${act}.`, act]])),
      ...acts.flatMap((act) => [[`With a grin THE COOK ${act}.`, act], [`THE COOK ${act}, grinning at THE MONK.`, act], [`THE COOK lands in a crouch. His eyes lock on THE MONK. He ${act}.`, act]]),
    ];
    for (const hidden of [['THE COOK'], ['THE COOK', 'THE MONK']]) for (const [written, act] of longer) {
      const kept = textKeepingFacesAway(written, hidden, pair);
      const before = kept.slice(0, Math.max(0, kept.indexOf(act)));
      const isTheirs = /THE MONK\b/.test(act) || !/(?:^|[,.] |and )(?:THE )?MONK $/.test(before);
      if (!kept.includes(act) || !kept.includes('THE COOK') || !isTheirs || /\b(?:faces?|eyes?|grin\w*|glar\w*|jaw|teeth|gaze|brow)\b/i.test(kept) || textKeepingFacesAway(kept, hidden, pair) !== kept) wrong.push(`${written} → ${kept}`);
    }
    for (const hidden of [['THE COOK'], ['THE COOK', 'THE MONK']]) for (const look of looks) for (const joint of joints) for (const [deed, ...parts] of deeds) {
      const written = `${look}${joint}${joint === '. ' ? deed.charAt(0).toUpperCase() + deed.slice(1) : deed}.`;
      const kept = textKeepingFacesAway(written, hidden, pair);
      const isWhole = parts.every((part) => kept.toLowerCase().includes(part)) && ['THE COOK', 'THE MONK'].every((name) => !written.includes(name) || kept.includes(name));
      const isClean = !/\b(?:faces?|eyes?|grin\w*|smil\w*|smirk\w*|glar\w*|scowl\w*|jaw|teeth|mouth|gaze|cheek|snarl\w*)\b/i.test(kept) && !/\bhead (?:snap|widen)\b|THE COOK trade|\b(?:and|then|as)[.,;]/.test(kept);
      if (!isWhole || !isClean || textKeepingFacesAway(kept, hidden, pair) !== kept) wrong.push(`${written} → ${kept}`);
    }
    expect(wrong).toEqual([]);
  });

  it('knows whose look it is from whom it is aimed at, and a look from what is done after it', () => {
    for (const [written, kept] of [
      ['THE STRIPED MONK, eyes locked on THE HERON, charges and drives a shoulder into his chest.', 'THE STRIPED MONK, turning to THE HERON, charges and drives a shoulder into his chest.'],
      ['THE STRIPED MONK lands in a crouch. His eyes lock on THE HERON. He drives a knee into his chest.', 'THE STRIPED MONK lands in a crouch. He turns to THE HERON. He drives a knee into his chest.'],
      ["THE STRIPED MONK's eyes narrow, and with one hand he catches THE HERON's blade.", "THE STRIPED MONK tenses, and with one hand he catches THE HERON's blade."],
      ["THE HERON ducks. THE STRIPED MONK's jaw tightens, and with a roar he hurls THE HERON through the door.", 'THE HERON ducks. THE STRIPED MONK tenses, and with a roar he hurls THE HERON through the door.'],
      ['THE STRIPED MONK charges, drives a knee into THE HERON, and grins.', 'THE STRIPED MONK charges, drives a knee into THE HERON.'],
      ["THE STRIPED MONK catches THE HERON's wrist with a smile.", "THE STRIPED MONK catches THE HERON's wrist."],
      ['THE HERON hits THE STRIPED MONK with a grin.', 'THE HERON hits THE STRIPED MONK with a grin.'],
      ['THE STRIPED MONK leans aside, then flicks his forehead with one finger.', 'THE STRIPED MONK leans aside, then flicks his head with one finger.'],
      ['THE HERON grips his jaw and lifts THE STRIPED MONK off the floor.', 'THE HERON grips his head and lifts THE STRIPED MONK off the floor.'],
      ["THE STRIPED MONK's cheek bulges round THE HERON's fist.", "THE HERON's fist drives into THE STRIPED MONK's head."],
      ["THE STRIPED MONK's teeth sink into THE HERON's shoulder.", "THE STRIPED MONK bites into THE HERON's shoulder."],
      ['In a blink the blade is through his sleeve.', 'In an instant the blade is through his sleeve.'],
      ['THE STRIPED MONK looks THE HERON in the eye and nods.', 'THE STRIPED MONK turns to THE HERON and nods.'],
      ['THE STRIPED MONK and THE HERON lock eyes, then charge.', 'THE STRIPED MONK and THE HERON square off, then charge.'],
      ['THE STRIPED MONK turns his face away as the blast hits.', 'THE STRIPED MONK turns his head away as the blast hits.'],
      ['THE STRIPED MONK opens one eye. THE HERON is gone.', 'THE STRIPED MONK tenses. THE HERON is gone.'],
      ['THE STRIPED MONK shields his eyes from the glare.', 'THE STRIPED MONK shields his head from the glare.'],
      ['THE STRIPED MONK cracks a smile and lunges.', 'THE STRIPED MONK lunges.'],
    ]) expect(told(written), written).toBe(kept);
  });

  it('leaves a face that is seen its own, and a blow that comes with a grin', () => {
    for (const [written, kept] of [
      ['THE HERON charges with his mouth wide open in a scream.', 'THE HERON charges with his mouth wide open in a scream.'],
      ['THE HERON dodges the punch with his eyes closed.', 'THE HERON dodges the punch with his eyes closed.'],
      ["THE HERON's knee drives up under the chin.", "THE HERON's knee drives up under the head."],
      ['THE STRIPED MONK sidesteps, then with a grin slams THE HERON into the floor.', 'THE STRIPED MONK sidesteps, then slams THE HERON into the floor.'],
      ['THE STRIPED MONK ducks and with a cold smile drives an elbow into the wall.', 'THE STRIPED MONK ducks and drives an elbow into the wall.'],
      ['THE HERON pins THE STRIPED MONK and grinds his face into the tiles.', 'THE HERON pins THE STRIPED MONK and grinds his head into the tiles.'],
      ['THE HERON wraps a hand over his face and drives him into the ground.', 'THE HERON wraps a hand over his head and drives him into the ground.'],
      ['THE STRIPED MONK wraps a hand over his face and staggers.', 'THE STRIPED MONK wraps a hand over his head and staggers.'],
      ['THE STRIPED MONK cracks his knuckles grinning and swings.', 'THE STRIPED MONK cracks his knuckles and swings.'],
      ['THE HERON charges, drives a knee into THE STRIPED MONK, and his eyes bulge.', 'THE HERON charges, drives a knee into THE STRIPED MONK.'],
    ]) expect(told(written), written).toBe(kept);
  });

  it('snaps no head open, and lets no foot planted in a face go astray', () => {
    for (const [written, kept] of [
      ["THE STRIPED MONK's eyes snap open and he catches the blade.", 'THE STRIPED MONK catches the blade.'],
      ["THE STRIPED MONK's fist lands, his eyes roll and his body flies.", "THE STRIPED MONK's fist lands and his body flies."],
      ["THE HERON pushes until THE STRIPED MONK's eyes widen.", 'THE HERON pushes until THE STRIPED MONK tenses.'],
      ["THE STRIPED MONK's eyes lock on the falling blade and he steps aside.", 'THE STRIPED MONK steps aside.'],
      ["THE HERON plants a foot in THE STRIPED MONK's face and pushes off.", "THE HERON plants a foot against THE STRIPED MONK's head and pushes off."],
      ["THE STRIPED MONK's face slams into the wall.", "THE STRIPED MONK's head slams into the wall."],
      ["THE STRIPED MONK's jaw snaps sideways.", "THE STRIPED MONK's head snaps sideways."],
      ["Sweat runs down THE STRIPED MONK's cheek as he lunges.", "Sweat runs down THE STRIPED MONK's shoulders as he lunges."],
      ["THE HERON holds a blade at THE STRIPED MONK's chin.", "THE HERON holds a blade at THE STRIPED MONK's head."],
    ]) expect(told(written), written).toBe(kept);
  });

  it('leaves whole sentences behind, in the wordings our director uses', () => {
    for (const [written, kept] of [
      ['THE STRIPED MONK crashes through the glass and tumbles through flying debris, eyes wide and arms flung out.', 'THE STRIPED MONK crashes through the glass and tumbles through flying debris, arms flung out.'],
      ["THE STRIPED MONK's limbs fly wide and his eyes widen as the glass cracks behind him.", "THE STRIPED MONK's limbs fly wide as the glass cracks behind him."],
      ['THE STRIPED MONK glares down as his swing cuts empty air.', "THE STRIPED MONK's swing cuts empty air."],
      ['THE STRIPED MONK leans over with a pleased, almost impressed smile and looks down toward THE HERON.', 'THE STRIPED MONK leans over and looks down toward THE HERON.'],
      ['THE STRIPED MONK sprawls low with his eyes half shut and reaches up with one arm.', 'THE STRIPED MONK sprawls low and reaches up with one arm.'],
      ['THE STRIPED MONK arches backward, face turned up and left, startled.', 'THE STRIPED MONK arches backward, left, startled.'],
      ['THE STRIPED MONK rises to a crouch, arms spreading, his startled face breaking into a grin.', 'THE STRIPED MONK rises to a crouch, arms spreading.'],
      ['THE STRIPED MONK lunges. Their faces are tense and focused. THE HERON ducks.', 'THE STRIPED MONK lunges. THE HERON ducks.'],
      ['THE STRIPED MONK pushes himself up. His raised hand and alert eyes show that the fight goes on.', 'THE STRIPED MONK pushes himself up. His raised hand shows that the fight goes on.'],
      ['Bent legs tangle; THE STRIPED MONK grimaces.', 'Bent legs tangle; THE STRIPED MONK tenses.'],
      ["THE STRIPED MONK drives an arm into THE HERON's torso; the face turns away and both feet leave the tiles.", "THE STRIPED MONK drives an arm into THE HERON's torso; both feet leave the tiles."],
      ['THE STRIPED MONK holds a stick at the corner of his mouth, his eyes half-lidded.', 'THE STRIPED MONK holds a stick.'],
      ['THE STRIPED MONK flicks a stone away while wearing a calm, knowing smile.', 'THE STRIPED MONK flicks a stone away.'],
      ['THE STRIPED MONK flicks a finger. He wears a slight, composed smile.', 'THE STRIPED MONK flicks a finger.'],
      ['THE STRIPED MONK flicks a finger. His eyes open wide, then settle into a small, composed smile.', 'THE STRIPED MONK flicks a finger.'],
      ['THE STRIPED MONK surges forward. His eyes stay fixed and determined despite the damage on his face.', 'THE STRIPED MONK surges forward.'],
      ["THE STRIPED MONK extends an arm, and we see his smiling face and raised hand.", 'THE STRIPED MONK extends an arm, and we see his head and raised hand.'],
      ['THE STRIPED MONK listens with a hand at his chin.', 'THE STRIPED MONK listens.'],
      ['Bright white hair stands against black fabric, black hair and dark facial marks; warm skin, grey concrete.', 'Bright white hair stands against black fabric, black hair; warm skin, grey concrete.'],
      ['Dark facial marks and black fabric against pale stone.', 'Black fabric against pale stone.'],
      ['THE STRIPED MONK, with thick black facial lines, raises a fist.', 'THE STRIPED MONK raises a fist.'],
      ['THE STRIPED MONK, eyes wide, raises a fist.', 'THE STRIPED MONK raises a fist.'],
      ['THE STRIPED MONK flicks a finger. He wears a slight, composed smile and nods.', 'THE STRIPED MONK flicks a finger. He nods.'],
      ['Cool, low side light catches faces and the car interior.', 'Cool, low side light catches figures and the car interior.'],
      ['THE STRIPED MONK faces two of them.', 'THE STRIPED MONK faces two of them.'],
      ["THE HERON's facial scar shows. THE STRIPED MONK lunges.", "THE HERON's facial scar shows. THE STRIPED MONK lunges."],
      ['THE STRIPED MONK lowers his gaze and nods.', 'THE STRIPED MONK nods.'],
      ["Grinning through clenched teeth, THE STRIPED MONK swings.", 'THE STRIPED MONK swings.'],
    ]) expect(told(written), written).toBe(kept);
  });

  it('knows a place from a part of a face', () => {
    for (const text of [
      'THE STRIPED MONK kicks THE HERON through the temple wall.', 'THE HERON sprints toward the temple.', 'THE STRIPED MONK dives into the mouth of the cave.',
      'In the eye of the storm THE HERON and THE STRIPED MONK trade ten blows.', 'THE STRIPED MONK runs up the cliff face.', 'The glare of the headlights sweeps over THE STRIPED MONK.',
    ]) expect(told(text)).toBe(text);
    expect(told("THE HERON's elbow cracks against THE STRIPED MONK's left temple.")).toBe("THE HERON's elbow cracks against THE STRIPED MONK's head.");
  });

  it('says nothing when there was only the face', () => {
    expect(told("THE STRIPED MONK's red eyes narrow.")).toBe('');
  });
});

describe('a camera that keeps a face away', () => {
  const camera = (view: string, act = 'THE STRIPED MONK lunges at THE HERON.') => cameraKeepingFacesAway(view, act, away, cast);

  it('turns a view of the face to the back', () => {
    for (const view of ["Close on THE STRIPED MONK's face, pushing in", 'Waist-up, front-on on THE STRIPED MONK', "Extreme close-up of THE STRIPED MONK's eyes"]) {
      expect(camera(view), view).toBe("From behind THE STRIPED MONK, low, past the shoulder");
    }
  });

  it('keeps a view that never had it', () => {
    for (const view of ["Low behind THE STRIPED MONK, tracking", "Over THE STRIPED MONK's shoulder onto THE HERON's face", "Macro on THE STRIPED MONK's fist", 'Extreme wide from the street, both tiny', 'Straight down from above']) {
      expect(camera(view), view).toBe(view);
    }
  });

  it('asks whose back it is, and never takes one fighter\'s for the other\'s', () => {
    for (const view of ["Over THE HERON's shoulder onto THE STRIPED MONK, front-on", 'Low behind THE HERON, tracking']) {
      expect(camera(view), view).toBe('From behind THE STRIPED MONK, low, past the shoulder');
    }
    expect(camera('Low angle from the front, THE STRIPED MONK racing at us, dust behind')).toBe('From behind THE STRIPED MONK, low, past the shoulder');
    expect(camera("Low past THE STRIPED MONK's sash at the lens; THE HERON advances toward us")).toBe("Low past THE STRIPED MONK's sash at the lens; THE HERON advances toward us");
  });

  it('leaves the others their close-ups', () => {
    for (const view of ["Close on THE HERON's face and upper body, tracking", 'Medium on THE HERON, low', "Close frontal view of THE HERON's face and outstretched arm"]) expect(camera(view, 'THE HERON charges at THE STRIPED MONK.'), view).toBe(view);
  });

  it('never goes all the way round him', () => {
    expect(camera('Low, tracking, circling them')).toBe('Low, tracking, THE STRIPED MONK with the back to the lens');
    expect(camera('Orbiting THE HERON and THE STRIPED MONK')).toBe('From behind THE STRIPED MONK, low, past the shoulder');
    expect(camera('Low behind THE STRIPED MONK, half a circle round the back')).toBe('Low behind THE STRIPED MONK, half a circle round the back');
    expect(viewWithoutCircling('The camera orbits all the way round both fighters, tracks at ankle height, whip pans.')).toBe('Tracks at ankle height, whip pans.');
    // An angle is no part of a circle, and half a circle excuses only itself.
    expect(viewWithoutCircling('High three-quarter wide, orbiting the crossed bodies; cut in on the rush.')).toBe('High three-quarter wide; cut in on the rush.');
    expect(viewWithoutCircling('Half a circle behind the back, then racing round them.')).toBe('Half a circle behind the back');
    for (const view of ['360 around them', 'Spirals around the clash', 'Swinging round to the front']) expect(viewWithoutCircling(`Low, ${view}`), view).toBe('Low');
    for (const kept of ['Sweeping round the corner of the bridge.', 'Half a circle behind the back, tracks at ankle height.', 'A quarter-orbit behind his shoulder.']) expect(viewWithoutCircling(kept)).toBe(kept);
  });

  it('hides both of two, whichever of them the view is on', () => {
    const both = ['THE HERON', 'THE STRIPED MONK'];
    const act = 'THE HERON and THE STRIPED MONK trade blows.';
    for (const view of ['Close on THE STRIPED MONK, front-on', 'Medium two-shot of THE HERON and THE STRIPED MONK', 'Low, tracking', "Over THE HERON's shoulder onto THE STRIPED MONK, front-on", "Close on THE HERON's face"]) {
      const kept = cameraKeepingFacesAway(view, act, both, cast);
      for (const name of both) expect(showsFaceOf(name, { camera: kept, act }, cast), `${view} → ${kept}`).toBe(false);
      expect(kept).not.toMatch(/front-on|face/);
    }
    // Whatever view it falls back on hides them, and is left alone when it is gone over again.
    for (const longer of ['', ' again', ' and fall']) {
      const kept = cameraKeepingFacesAway('Low, tracking', `${act}${longer}`, both, cast);
      expect(cameraKeepingFacesAway(kept, `${act}${longer}`, both, cast)).toBe(kept);
    }
    expect(cameraKeepingFacesAway("Low close on THE STRIPED MONK; THE HERON's back at frame edge", act, both, cast)).not.toContain('THE STRIPED MONK');
    expect(cameraKeepingFacesAway('Low behind THE HERON, tracking', act, both, cast)).toBe('Low behind THE HERON, tracking, THE HERON filling the frame and hiding THE STRIPED MONK');
  });

  it('says where he stands in any other shot he is in, and nothing of a shot he is not in', () => {
    expect(camera('Side view, racing alongside')).toBe('Racing alongside, THE STRIPED MONK with the back to the lens');
    expect(camera('Close on THE HERON', 'THE HERON laughs.')).toBe('Close on THE HERON');
  });
});

describe('whether a shot would show a face', () => {
  it('reads the camera and the act', () => {
    const shows = (view: string, act: string) => showsFaceOf('THE STRIPED MONK', { camera: view, act }, cast);
    expect(shows('Close on THE STRIPED MONK, front-on', 'He lunges.')).toBe(true);
    expect(shows('Low from behind THE STRIPED MONK', 'THE STRIPED MONK grins.')).toBe(true);
    expect(shows('Side view', 'THE STRIPED MONK throws a hook at THE HERON.')).toBe(true);
    expect(shows('Low from behind THE STRIPED MONK', 'THE STRIPED MONK throws a hook at THE HERON.')).toBe(false);
    expect(shows('Close on THE HERON', 'THE HERON grins.')).toBe(false);
  });
});
