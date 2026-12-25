/**
 * The ready-made motions that are done once. The others are played over and over until the shot ends.
 *
 * A motion repeats where it is something that goes on by itself: a dance, a crawl, a roll, push-ups,
 * punches at the air. One that is a single act is not. Repeated, a step into a kick or through a
 * door walked the person through the ball and the wall, and somebody who sat down sat down again.
 * After it they stand there, relaxed, until the shot ends (`stands`), or stay as it left them where
 * that is what it is: seated, on the ground, arms folded (`stays`).
 */
const ONCE: Readonly<Record<string, 'stands' | 'stays'>> = {
  // One step into it, and the ball, the door, the ledge or the other person is where it is.
  'soccer-kick': 'stands',
  'baseball-pitch': 'stands',
  'bowling-throw': 'stands',
  'football-throw': 'stands',
  'frisbee-throw': 'stands',
  'throw-overhand': 'stands',
  'basketball-layup': 'stands',
  'open-door-step': 'stands',
  'climb-up-ledge': 'stands',
  'hail-taxi': 'stands',
  'knife-lunge': 'stands',
  'sword-thrust': 'stands',
  'tackle-lunge': 'stands',
  'takedown-lunge': 'stands',
  // The one obstacle, gap or fall there is; a run that ends in a stop.
  'vault-obstacle': 'stands',
  'leap-gap': 'stands',
  'slide-under': 'stands',
  'slide-feet-first': 'stays',
  'sprint-skid-stop': 'stands',
  'hard-landing-crouch': 'stands',
  'dive-dodge': 'stands',
  cartwheel: 'stands',
  jump: 'stands',
  // Struck, tripped or blown over by one thing, and down for good where it puts them down.
  'hit-reaction-head': 'stands',
  'hit-reaction-body': 'stands',
  'stagger-back': 'stands',
  'stagger-explosion-shield': 'stands',
  'stumble-trip': 'stands',
  'knocked-down': 'stands',
  'stumble-back-fall': 'stays',
  'fall-backwards': 'stays',
  'knockdown-fall': 'stays',
  'ko-collapse': 'stays',
  'trip-and-fall-flat': 'stays',
  'thrown-backward': 'stays',
  'blown-back-explosion': 'stays',
  // From one way of being to another, which they are in then.
  'sit-down': 'stays',
  'stand-up': 'stands',
  'lie-down-sleep': 'stays',
  'get-up-from-ground': 'stands',
  'arms-crossed-settle': 'stays',
  'hands-on-hips': 'stays',
  'lift-and-carry': 'stays',
  'sob-cry': 'stays',
  // One ball, struck or caught once.
  'basketball-shoot': 'stands',
  'golf-swing': 'stands',
  'tennis-serve': 'stands',
  'tennis-forehand': 'stands',
  'baseball-swing': 'stands',
  'volleyball-spike': 'stands',
  'catch-object': 'stands',
  'goal-celebration': 'stays',
  'victory-flex': 'stands',
  // The door is open after it, or shut.
  'open-door': 'stands',
  'close-door': 'stands',
  // Said once with the body, or one errand of the hands.
  wave: 'stands',
  bow: 'stands',
  'bow-formal': 'stands',
  salute: 'stands',
  'point-ahead': 'stands',
  shrug: 'stands',
  facepalm: 'stands',
  'thinking-chin': 'stands',
  'kiss-lean': 'stands',
  'check-watch': 'stands',
  'phone-call': 'stands',
  'photo-snap': 'stands',
  'toast-raise-glass': 'stands',
  'reach-high-shelf': 'stands',
  'kneel-tie-shoe': 'stands',
  'shoot-squirt-gun': 'stands',
  // The end of a dance.
  'breakdance-freeze': 'stands',
  'spin-freeze': 'stays',
};

/** What somebody does after a motion that is done once, or null for one that goes on. */
export const afterMotion = (motionId: string): 'stands' | 'stays' | null => (Object.hasOwn(ONCE, motionId) ? ONCE[motionId]! : null);
