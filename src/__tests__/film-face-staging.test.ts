import { describe, expect, it } from 'vitest';

import { cameraKeepingFacesAway, lookWithoutFace, marksWithoutFace, showsFaceOf, textKeepingFacesAway, viewWithoutCircling } from '@/lib/film-face-staging';

const cast = [{ screenName: 'THE HERON' }, { screenName: 'THE STRIPED MONK' }, { screenName: 'THE STRIPED MONK ELDER' }];
const away = ['THE STRIPED MONK'];
const told = (text: string) => textKeepingFacesAway(text, away, cast);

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
    expect(told("THE HERON vanishes before THE STRIPED MONK's eyes.")).toBe('THE HERON vanishes.');
  });

  it('leaves each move to whoever made it', () => {
    expect(told("THE STRIPED MONK smirks at THE HERON, who drives a knee into THE STRIPED MONK's ribs.")).toBe("THE HERON drives a knee into THE STRIPED MONK's ribs.");
    expect(told("THE STRIPED MONK glares at THE HERON, whose blade falls.")).toBe("THE HERON's blade falls.");
    expect(told("THE HERON kicks low, THE STRIPED MONK's eyes widen, and he falls.")).toBe('THE HERON kicks low, and THE STRIPED MONK falls.');
    expect(told('THE STRIPED MONK grins, both hands rising.')).toBe('THE STRIPED MONK, both hands rising.');
    expect(textKeepingFacesAway('THE HERON and THE STRIPED MONK glare, then charge.', ['THE HERON', 'THE STRIPED MONK'], cast)).not.toMatch(/glare/);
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
      ['Bent legs tangle; THE STRIPED MONK grimaces.', 'Bent legs tangle.'],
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
      ['THE STRIPED MONK flicks a finger. He wears a slight, composed smile and nods.', 'THE STRIPED MONK flicks a finger. THE STRIPED MONK nods.'],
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
    for (const kept of ['Half a circle behind the back, tracks at ankle height.', 'A quarter-orbit behind his shoulder.']) expect(viewWithoutCircling(kept)).toBe(kept);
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
