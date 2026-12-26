import { describe, expect, it } from 'vitest';

import { cameraKeepingFacesAway, lookWithoutFace, marksWithoutFace, showsFaceOf, textKeepingFacesAway } from '@/lib/film-face-staging';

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

  it('says where he stands in any other shot he is in, and nothing of a shot he is not in', () => {
    expect(camera('Side view, racing alongside')).toBe('Side view, racing alongside, THE STRIPED MONK with the back to the lens');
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
