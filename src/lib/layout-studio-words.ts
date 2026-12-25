// Every word Layout Studio shows or says to a creator, in one place, so a change of wording is one
// edit and a reviewer reads them together. No other studio file holds a sentence of its own.
import type { LightingPresetId } from '@/vendor/blockout/engine/types';

import type { LayoutLightSide } from './layout-light';
import { formatTimecode } from './layout-studio-timeline-math';

export const LAYOUT_STUDIO_NAME = 'Layout Studio';

/** `LAYOUT_LIMITS.nameLength`, restated: this module holds words and imports no engine. */
const LAYOUT_NAME_LENGTH = 60;

export const LAYOUT_STUDIO_WORDS = {
  pageTitle: LAYOUT_STUDIO_NAME,
  pageDescription: 'Block a shot in 3D and export a layout clip a video model follows.',

  /** While the studio's code is on its way. Read by a screen reader; the placeholder draws no words. */
  loading: 'Loading Layout Studio',

  loadFailed: {
    title: 'Layout Studio did not load',
    body: 'Check your connection, then try again.',
    retry: 'Try again',
  },

  viewFailed: {
    title: 'The 3D view could not start',
    body: 'This browser did not give the page a 3D canvas. Close other tabs that draw 3D, or open Layout Studio in Chrome or Edge on a computer.',
    retry: 'Reload the 3D view',
  },

  /** Approved 2026-12-20. */
  smallScreen: {
    title: 'Layout Studio needs a larger screen',
    body: 'Open it on a laptop or desktop.',
  },

  /** Approved 2026-12-20, for the export step. */
  noEncoder: {
    title: "This browser can't make the clip",
    body: 'Open Layout Studio in Chrome or Edge on a computer.',
  },

  /** Approved 2026-12-20, for a save that found a newer copy. */
  changedElsewhere: {
    title: 'This layout was changed somewhere else.',
    loadNewer: 'Load the newer version',
    keepMine: 'Keep mine as a copy',
  },

  /** An agent changed the open layout and the studio took the change (coordinator's words, 2026-12-22). Also what Undo names. */
  updatedByAgent: 'Updated by your agent',
  /** A newer version made in another place (another tab, or nobody the studio can name) was taken in place. Also what Undo names. */
  updatedElsewhere: 'Changed somewhere else',

  /** The chat assistant (plan decision 5). Written by us and not read by the owner line by line: they are what a creator reads once the assistant is open. */
  assistant: {
    /** The bar's button, and the panel's name. */
    open: 'Assistant',
    close: 'Close the assistant',
    title: 'Assistant',
    intro: 'Say what should happen in the shot, or what to change. Every change can be undone.',
    /**
     * Said before the first message: what one costs. The figure is the owner's "about 4 credits",
     * and "by what it uses" holds because a call that was given up is charged to nobody
     * (`LAYOUT_ASSISTANT_CHARGES_GIVEN_UP_CALLS`). The second sentence is the hold: the ledger sets
     * aside the most a message can cost (109 credits, or the whole of a smaller balance) until the
     * answer is in, which a creator can meet as a render refused meanwhile. The figure is not
     * said: that is ours, not a decision of the owner's. What a message did cost is said under
     * its answer.
     */
    price: 'A message is charged by what it uses, usually about 4 credits. More is set aside while it works, and the rest comes back.',
    /**
     * Ways to begin, offered in the empty panel. A tap fills the box and a message that is sent is
     * paid for, so each one can be sent as it stands: it names only who is in the open shot's
     * scene, and none leans on another having been sent first (layout-assistant-examples.ts
     * chooses among these and gives the names).
     */
    examples: {
      /** Nobody is in the scene yet: three beginnings, each whole, of things the catalog has. */
      empty: [
        'Put a woman called June at a table, and have a man walk in and sit.',
        'Park a sedan, and have a woman walk up to it.',
        'Put a man and a woman facing each other, in a medium two-shot.',
      ],
      /** People are in the scene, and none has a name an example can repeat. */
      unnamed: ['Move everyone two metres to the left.', 'Make the camera circle the scene slowly.', 'Add one more person, facing the camera.'],
      /** One person has a name. */
      one: (name: string) => [`Move ${name} two metres to the left.`, `Make the camera circle ${name} slowly.`, `Put a woman beside ${name}, facing the camera.`],
      /** Two or more do: the first two. */
      two: (first: string, second: string) => [
        `Move ${first} two metres to the left.`,
        `Make the camera circle ${first} and ${second} slowly.`,
        `Have ${first} walk over to ${second} and stop.`,
      ],
    },
    field: 'Message the assistant',
    placeholder: 'What should change?',
    send: 'Send',
    working: 'Working on it…',
    /** What the studio took the change as, and what Undo names. */
    changed: 'Changed by the assistant',
    /** Said in the bar when something tries to change the layout while a message is answered. */
    waitForAnswer: 'The assistant is working. Wait for its answer to change the layout.',
    /** Under an answer once it is charged. */
    cost: (credits: number) => (credits === 1 ? '1 credit' : `${credits} credits`),
    undo: 'Undo this',
    /** Under the field, while what is typed is longer than a message can be. */
    tooLong: (limit: number) => `A message can be ${limit.toLocaleString('en-US')} characters at most. Shorten it to send.`,
    retry: 'Try again',
    topUp: 'Top up',
    you: 'You',
    it: 'Assistant',
    whatChanged: (count: number) => `What changed (${count})`,
    toCheck: 'To check in this shot',
    /**
     * "Try again" pressed in another layout than the message was sent to (a copy kept meanwhile).
     * The message may have been applied and charged in the first one, so nothing is sent here in
     * its name, and nothing is promised about a second charge: sending it here is a new message.
     */
    sentElsewhere: (title: string) =>
      `That message was sent to “${title}”, the layout that was open then, and may already have gone through there. Nothing was sent to this layout. To make the change here too, send the message again: it is then a new message, charged as one.`,
    openLayout: (title: string) => `Open “${title}”`,
    /** A change taken with no words from the model. */
    changedNoWords: 'Done.',
    /** Why a message was not sent or not answered. */
    problems: {
      notStored: 'The layout could not be saved, so nothing was asked. Sort out the save, then send it again.',
      conflict: 'This layout was changed somewhere else. Choose which version to keep, then send it again.',
      readOnly: 'This layout cannot be changed here.',
      exporting: 'A clip is being made. Send it when the export is done.',
      /** An agent's clip is being drawn or sent from this studio. */
      agentClip: 'A clip is being made for your agent. Send it when that is done.',
      credits: 'You are out of credits. Top up, then send it again.',
      moved: 'The layout changed while this was being worked on. Nothing was changed and no credits were charged. Send it again.',
      /** The same, where the page was behind the server and has now opened the newer version. */
      movedLoaded:
        'The layout was changed somewhere else while this was being worked on, and the newer version is open here now. This message changed nothing and no credits were charged. Send it again.',
      /** The same, where the page already had the newer version: an agent's change it followed while the message was answered. */
      movedHere:
        'The layout was changed somewhere else while this was being worked on, and that change is already here. This message changed nothing and no credits were charged. Send it again.',
      /** The same, where the newer version cannot be opened yet (a clip is being made, something is held). */
      movedBusy: 'The layout was changed somewhere else while this was being worked on. This message changed nothing and no credits were charged. Try again in a moment.',
      busy: 'This message is still being answered.',
      /**
       * Not a lack of credits: another charge or a render of the creator's is pending, and its
       * credits are spoken for. With `more`, how many credits would let the message through now.
       */
      accountBusy: (more: number | null) =>
        more === null
          ? 'Something of yours is still running. Send this when it finishes.'
          : // The wait comes first: it costs nothing. The figure is what the balance lacks of the
            // most a message can be held for beside what is running, far above what one costs.
            `Something of yours is still running. Send this when it finishes: it needs no more credits then. To send it now, your balance has to cover the most a message can cost, which takes ${
              more === 1 ? '1 more credit' : `${more} more credits`
            }.`,
      limited: (minutes: number) => `That is a lot of messages. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`,
      /** Several messages in a row got no answer that could be used: nothing is wrong with the creator's account. */
      coolingDown: (minutes: number, slow = false) =>
        `${slow ? 'The assistant has been slow to answer' : 'The assistant could not answer several times running'}, so it is taking a break. Try again in ${
          minutes === 1 ? 'a minute' : minutes <= 90 ? `${minutes} minutes` : `about ${Math.round(minutes / 60)} hours`
        }.`,
      notReady: 'The assistant is not available yet.',
      tooLarge: 'This layout is too large for the assistant. Change it by hand, or work in a layout with fewer subjects.',
      failed: 'The assistant could not answer. Nothing was changed and no credits were charged.',
      /** The server turned this request down as it is (a 4xx): said of the request, with no claim about what an earlier one did. */
      refused: 'That message could not be taken as it is.',
      unreachable: 'The assistant could not be reached. Check the connection and try again.',
      /** The message may have been applied and charged: nothing is said of either. The same key is sent again. */
      unknown: 'We could not tell whether that went through. Try again: it will not be charged twice.',
      signedOut: 'You are signed out. Sign in again to use the assistant.',
      /** The change was made on the server and cannot be shown yet: a clip is being made, or a save waits. */
      waiting: 'The change is made and will show here as soon as the studio is free.',
      /** A change that waited belongs to the layout it was made to: another one is open now (a copy kept meanwhile). */
      waitingElsewhere: 'That change was made to the layout that was open when you asked, and is stored there. A different layout is open now, so it is not shown here.',
    },
  },

  /**
   * A clip an agent asked for, made by this studio. The agent is named by its app ("Claude"). The
   * lines the bar says are held to its fifty characters by layout-agent-export-notice.test.tsx,
   * with a name as long as the ones we register.
   */
  agentExport: {
    anAgent: 'Your agent',
    title: (who: string, shot: string) => (shot ? `${who} asked for a clip of shot ${shot}` : `${who} asked for a clip of this layout`),
    filmTitle: (who: string, film: string) => `${who} asked for a clip of the film ${film}`,
    /** The creator is typing, dragging or exporting: nothing is held until they let go. */
    waiting: 'It starts when you finish what you are doing.',
    storing: 'Saving the clip for it',
    stop: 'Stop',
    made: (who: string) => `Clip made for ${who}.`,
    stopped: (who: string) => `Clip stopped. ${who} will be told.`,
    failed: (who: string) => `The clip for ${who} was not made.`,
    /** Said when something tries to change the layout while the clip is drawn, a second or two. */
    wait: 'A clip is being made for your agent. One moment.',
  },

  outline: {
    title: 'In this scene',
    camera: 'Camera',
    /** The eye beside a subject. Its name is the row's own, which describes the button. */
    hide: 'Hide in the free view',
    show: 'Show in the free view',
    hid: (count: number) => (count === 1 ? 'Hidden in the free view. The camera still sees it.' : `${count} things hidden in the free view. The camera still sees them.`),
    shownAll: 'Everything is shown again.',
    /** H with an effect selected. */
    effectStays: 'An effect cannot be hidden. Its times and its strength are in the panel.',
  },

  view: {
    label: '3D view',
    description: 'Drag to look around the scene. Scroll to move closer. Use the timeline to play the shot.',
    whichView: 'View',
    freeView: 'Free view',
    cameraView: 'Camera',
    /** The keys for what is selected, under the view. Help has them all. */
    keysForSubject: 'G move · R turn · S size · Shift+D copy · H hide · X remove · . fit',
    keysForCamera: 'G move · R turn · I key here · C look through · . fit',
  },

  /** The lines over the framed picture. Drafts of 2026-12-24: not yet read by the owner. */
  guides: {
    button: (on: string) => `Guides: ${on}`,
    kinds: { none: 'off', thirds: 'thirds', safe: 'safe area', phone: 'phone apps' },
  },

  transport: {
    region: 'Timeline',
    play: 'Play',
    pause: 'Pause',
    toStart: 'Back to the start',
    toEnd: 'To the end',
    previousFrame: 'Back one frame',
    nextFrame: 'Forward one frame',
    loop: 'Loop',
    scrubber: 'Time in the shot',
    filmScrubber: 'Time in the film',
  },

  /** The camera shaken at a moment, in Shoot's camera card. Drafts of 2026-12-24: not yet read by the owner. */
  shakes: {
    add: 'Shake the camera here',
    one: (number: number) => `Shake ${number}`,
    at: 'Shake at (s)',
    kind: 'How',
    kinds: { light: 'A light jolt', hard: 'A hard jolt', violent: 'A violent jolt', rumble: 'A rumble' },
    remove: 'Remove this shake',
    note: 'Shakes show when you look through the camera, and in the clip.',
    added: 'Added a camera shake',
    changed: 'Changed a camera shake',
    removed: 'Removed a camera shake',
    byEffects: (times: readonly number[]) => `Explosions, shockwaves and lightning shake a camera near them by themselves: here at ${times.slice(0, 6).join(', ')} s.`,
    still: 'Keep this camera still',
    stillWord: 'Kept the camera still',
    stilled: 'This camera is kept still: explosions, shockwaves and lightning do not shake it.',
    let: 'Let them shake it',
    letWord: 'Let effects shake the camera',
  },

  /** Who is in focus, in Shoot's camera card. Drafts of 2026-12-24: not yet read by the owner. */
  focus: {
    add: (subject: string) => `Focus on ${subject} here`,
    one: (number: number) => `Focus ${number}`,
    line: (subject: string, atS: number) => `${subject}, from ${atS} s`,
    remove: 'Remove this focus',
    note: 'The grey clip stays sharp all through, so say who is in focus in your prompt.',
    added: (subject: string) => `Focus on ${subject}`,
    removed: 'Removed a focus',
  },

  /** The film strip, under the timeline in Shoot. Drafts of 2026-12-24: not yet read by the owner. */
  film: {
    region: 'Shots and film',
    shots: 'Shots',
    openShot: (name: string) => `Open shot ${name}`,
    newShot: 'New shot',
    newShotHint: 'Another camera on the same action, starting from this shot’s camera',
    make: 'Make a film',
    makeHint: 'Cuts your shots together. You can change every cut after.',
    name: 'Film',
    which: 'Film on the strip',
    play: 'Play film',
    pause: 'Pause film',
    toShot: 'Back to the shot',
    viewLabel: 'The film, as it will be exported',
    cuts: (name: string) => `Cuts of ${name}`,
    /** One block: "Cut 2, shot 1B, 1.5 s". Its place in the row is what the arrow buttons change. */
    cut: (number: number, shot: string, seconds: string) => `Cut ${number}, shot ${shot}, ${seconds} s`,
    seconds: (seconds: string) => `${seconds} s`,
    addShot: 'Add this shot',
    addShotHint: 'Puts the open shot into the film, after the selected cut',
    trimStart: 'Drag to change where the cut starts',
    trimEnd: 'Drag to change where the cut ends',
    panelTitle: (number: number, shot: string) => `Cut ${number}: shot ${shot}`,
    from: 'From (s)',
    to: 'To (s)',
    comesIn: 'Comes in with',
    transitions: { cut: 'A straight cut', dissolve: 'A dissolve', fade: 'A fade from black' },
    transitionLength: 'Over (s)',
    speed: 'Speed',
    speeds: {
      normal: 'Normal',
      half: 'Half speed',
      quarter: 'Quarter speed',
      double: 'Twice as fast',
      middle: 'Slows down in the middle',
      own: 'Set point by point',
    },
    earlier: 'Move earlier',
    later: 'Move later',
    remove: 'Remove this cut',
    fadeOut: 'Fade to black at the end (s)',
    /** The film's shots have different shapes, and a clip has one. */
    oneShape: (aspect: string) => `Make every shot ${aspect}`,
    notes: 'Worth a look',
    /** The shot's own controls while a film is on screen: they are about a shot that is not shown. */
    onScreen: 'The film is on screen. Go back to the shot to change its camera and its people.',
    /** No room for a cut more. */
    full: (seconds: number, cuts: number) => `The film is full: a film holds ${seconds} s and ${cuts} cuts. Make a cut shorter first.`,
    edits: {
      newShot: (name: string) => `New shot ${name}`,
      made: 'Made a film of your shots',
      /** Said after it where a film could not hold every shot whole. The names left out may be many. */
      madeInPart: (seconds: number, cuts: number, cutShort: string | null, leftOut: readonly string[]) => {
        const most = 6;
        const names = leftOut.slice(0, most).join(', ') + (leftOut.length > most ? ` and ${leftOut.length - most} more` : '');
        const parts = [cutShort ? `shot ${cutShort} is cut short` : '', names ? `left out: ${names}` : ''].filter(Boolean);
        return `Made a film of your shots. A film holds ${seconds} s and ${cuts} cuts, so ${parts.join('; ')}`;
      },
      added: (name: string) => `Added shot ${name} to the film`,
      addedInPart: (name: string) => `Added as much of shot ${name} as the film has room for`,
      changed: (number: number) => `Changed cut ${number}`,
      moved: (number: number) => `Moved the cut to place ${number}`,
      removed: 'Removed the cut',
      fadeOut: 'Changed the end of the film',
      shape: (aspect: string) => `Every shot of the film is ${aspect}`,
    },
  },

  /** Drafts of 2026-12-20 for the editing pass: not yet read by the owner. */
  modes: {
    label: 'Step',
    stage: 'Stage',
    shoot: 'Shoot',
    deliver: 'Deliver',
  },

  /** Drafts of 2026-12-20 for the export pass: not yet read by the owner. */
  /** Deliver's card with the shot written as a prompt (layout-handoff.ts). */
  prompt: {
    title: 'The prompt',
    about: 'Your shot in words, to paste into any video model.',
    aboutFilm: 'Your film in words, a part for each cut, to paste into any video model.',
    model: 'Write it for',
    goal: 'What happens in this shot',
    /** One for each shot of a film. */
    goalOf: (shot: string) => `What happens in “${shot}”`,
    goalHint: 'June hails a taxi and walks to it.',
    text: 'Prompt',
    copy: 'Copy the prompt',
    copied: 'Copied',
    copyFailed: 'It could not be copied. Select the text and copy it.',
    loading: 'Writing the prompt',
    failed: 'The prompt could not be written.',
    retry: 'Write it again',
    doesNotFit: 'Does not fit',
    missing: 'Add to it',
    loose: 'Check in the result',
    leftOut: 'Left out to keep it short',
    /** Over the pictures the prompt calls by name: the video creator gives a picture its @name from the name it is given there. */
    pictures: 'Add these pictures, each under its @name',
    /** "@june: JUNE" */
    picture: (handle: string, name: string) => `${handle}: ${name}`,
  },
  deliver: {
    viewLabel: 'The layout clip, as it will be exported',
    modelTitle: 'Make the clip for',
    modelsLoading: 'Loading the models',
    noModels: 'No model takes a layout clip right now.',
    /** The catalog could not be read: no list is offered in its place, and the clip is held to no model. */
    modelsFailed: 'The models could not be loaded, so the clip is not checked against one.',
    modelsRetry: 'Try again',
    /** One model's limits, under its name: "Runs 4 to 15 s with a clip. Clips up to 15 s." Some models run longer without one. */
    modelRuns: (lengths: string) => `Runs ${lengths} with a clip.`,
    modelClipUpTo: (seconds: number) => `Clips up to ${seconds} s.`,
    clipTitle: 'The clip',
    /** "7 s · 1280 × 720 · 16:9 · 168 frames" */
    clipLine: (clip: { seconds: number; width: number; height: number; aspect: string; frames: number }) =>
      `${Math.round(clip.seconds * 100) / 100} s · ${clip.width} × ${clip.height} · ${clip.aspect} · ${clip.frames} frames`,
    clipLook: 'Grey shapes, evenly lit, a colour for each named subject. No grid, marks or labels.',
    /** Over the sentence that says what an effect's colour stands for. */
    effectWords: 'Effects are drawn in one colour each. Add this to your prompt:',
    fits: (model: string) => `It fits ${model}.`,
    /** Beside an Export that waits: what does not fit, and the press that fixes it, are in the card above. */
    exportNeedsFit: (model: string, what: 'shot' | 'film' = 'shot') => `Make the ${what} fit ${model} to export it.`,
    /** What the clip is of, where the layout has a film. */
    clipOf: 'Make the clip of',
    thisShot: 'The open shot',
    wholeFilm: (name: string) => `The film: ${name}`,
    filmCuts: (cuts: number) => `${cuts === 1 ? 'One cut' : `${cuts} cuts`}, with slow motion, dissolves and fades in the clip.`,
    filmLength: 'Trim its cuts on the film strip, or make two films of it.',
    setFilmLength: (seconds: number) => `Make the film ${seconds} s`,
    /** Under it. */
    setFilmLengthHow: 'It moves the end of the last cut.',
    exportFilm: 'Export the film',
    storyboard: 'Save storyboard',
    /** Beside it. */
    storyboardWhat: 'One picture with a frame of every cut, its number, time and lens.',
    storyboardSaved: 'The storyboard was saved.',
    storyboardFailed: 'The storyboard could not be drawn. Try again.',
    /** On a clip: the model whose limits it was held to, which the video creator opens on. */
    madeFor: (model: string) => `Made for ${model}.`,
    problems: {
      notARunLength: (model: string, lengths: string, seconds: number, what: 'shot' | 'film' = 'shot') => `${model} runs ${lengths} with a clip. This ${what} is ${seconds} s.`,
      clipTooLong: (model: string, seconds: number, most: number, what: 'shot' | 'film' = 'shot') => `${model} takes a clip of up to ${most} s. This ${what} is ${seconds} s.`,
      clipTooShort: (model: string, seconds: number, least: number, what: 'shot' | 'film' = 'shot') => `${model} takes a clip of ${least} s or more. This ${what} is ${seconds} s.`,
      shape: (model: string, aspect: string) => `${model} has no ${aspect} shape.`,
      shapeNone: (model: string) => `${model} has none of the studio's shapes.`,
    },
    setLength: (seconds: number) => `Set the shot to ${seconds} s`,
    setShape: (aspect: string) => `Set the shape to ${aspect}`,
    exportTitle: 'Layout clip',
    export: 'Export layout clip',
    exportAgain: 'Export again',
    /** Beside a clip that stands, once another model is chosen: the same shot, made for that one. */
    exportFor: (model: string) => `Export for ${model}`,
    checking: 'Getting the encoder ready',
    progress: (done: number, total: number) => `${done} of ${total} frames`,
    cancel: 'Cancel',
    cancelled: 'The export was cancelled.',
    /** Said when something tries to change the layout, or leave Deliver, while a clip is drawn. */
    waitForExport: 'The clip is being made. Cancel the export to change the layout.',
    failed: 'The clip could not be made. Try again.',
    /**
     * The bar's notice is one line, about fifty characters wide at 125% text, and is cut past
     * that: each line said there of a clip fits it (`layout-deliver-panel.test.tsx` holds them
     * to fifty). The whole sentences, with what to do, are with Deliver's actions.
     */
    finished: (frames: number) => `Exported ${frames} frames.`,
    /** Storing mostly ends a moment after the clip is made, and its line takes the first one's place: it says both. */
    finishedStored: (frames: number) => `Exported ${frames} frames. Saved to your account.`,
    finishedNotStored: (frames: number) => `Exported ${frames} frames. Not saved to your account.`,
    stale: 'The layout has changed since this clip was made.',
    /** Under a clip that was not saved, which holds an agent's change back while it can be sent again. */
    agentChangeWaits: 'Your agent changed this layout. Its change shows once the clip is saved, or when you leave Deliver.',
    player: 'The exported layout clip',
    firstFrame: 'First frame',
    lastFrame: 'Last frame',
    madeIn: (clip: { megabytes: string; seconds: string }) => `${clip.megabytes} MB, made in ${clip.seconds} s`,
    download: 'Download',
    storing: 'Saving the clip to your account',
    /** Said in the studio's live region as storing ends: the button that appears is not announced by itself. */
    stored: 'The clip is saved to your account.',
    notStored: 'The clip was not saved to your account.',
    clipInUseNotice: 'Not saved: the clip is stored with another layout.',
    /** Under the clip, with "Try again", where there is room to say why. */
    storeFailed: 'The clip was not saved to your account, so the video creator cannot open it yet.',
    /** The staged clip is on record with another layout (this one became a copy): the same press sends it afresh. */
    storeClipInUse: 'This clip is stored with another layout. Try again to store it with this one.',
    storeAgain: 'Try again',
    useInCreator: 'Use in the video creator',
  },

  bar: {
    undo: 'Undo',
    redo: 'Redo',
    save: {
      local: 'Sample layout',
      unsaved: 'Unsaved changes',
      saving: 'Saving',
      saved: 'Saved',
      failed: 'Not saved',
      conflict: 'Not saved',
    },
    saveAgain: 'Save again',
    /** A copy's name: the layout's, cut between characters where it would pass a name's length. */
    copyTitle: (title: string) => {
      const mark = ' (copy)';
      const characters = Array.from(title);
      while (characters.join('').length > LAYOUT_NAME_LENGTH - mark.length) characters.pop();
      return `${characters.join('').trimEnd()}${mark}`;
    },
  },

  /** Why a layout is not stored, said over the view. Drafts: not yet read by the owner. */
  saveProblems: {
    deleted: {
      title: 'This layout was deleted somewhere else.',
      body: 'What is open here is the only copy of it. Keep it as a new layout, or it is gone when you leave.',
    },
    storageFull: {
      title: 'Your layouts have filled their storage.',
      body: 'Delete a layout you no longer need, then save again.',
    },
    layoutLimit: {
      title: 'You have as many layouts as one account keeps.',
      body: 'Delete one you no longer need, then save again.',
    },
    tooLarge: {
      title: 'This layout is too large to save.',
      body: 'Take some of it out. It is saved at the next change that makes it fit.',
    },
    /** Any other refusal: the server's own sentence is the body. */
    refused: { title: 'This layout could not be saved.' },
    newerFailed: 'The newer version did not load. Check your connection, then try again.',
    copyFailed: 'The copy was not made. Check your connection, then try again.',
    copyAtLimit: 'The copy was not made: you have as many layouts as one account keeps. Delete one you no longer need, then try again.',
    copyStorageFull: 'The copy was not made: your layouts have filled their storage. Delete a layout you no longer need, then try again.',
    copyRefused: (reason: string) => (reason ? `The copy was not made: ${reason}` : 'The copy was not made.'),
    /** What the browser is asked to confirm when leaving would lose work. Browsers show their own words. */
    leave: 'This layout has changes that are not saved.',
  },

  /** Asked before the studio is left with work that leaving would lose. Drafts: not yet read by the owner. */
  leave: {
    unsaved: {
      title: 'Leave without saving?',
      message: 'The last changes to this layout are not stored. If you leave, they are lost.',
      confirmLabel: 'Leave without saving',
      cancelLabel: 'Stay',
      tone: 'danger',
    },
    duringExport: {
      title: 'Leave while the clip is being made?',
      message: 'The export stops and no clip is kept.',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
      tone: 'danger',
    },
  },

  notFound: {
    title: 'This layout is not here',
    body: 'It may have been deleted, or it belongs to another account.',
    toLayouts: 'Your layouts',
  },

  /** The list of a creator's layouts: the page before a layout is open. */
  layouts: {
    title: 'Your layouts',
    intro: 'Block a shot in 3D, then export a grey layout clip a video model follows.',
    /** In the studio's bar: the way back to the list. */
    back: 'Your layouts',
    newTitle: 'New layout',
    newSample: 'Start from the sample',
    newBlank: 'Blank layout',
    /** A new layout's name until its creator gives it one. */
    untitled: 'Untitled layout',
    /** In the studio's bar, for a blank layout nothing has been added to. */
    blankNotStored: 'New layout',
    loading: 'Loading your layouts',
    loadFailed: {
      title: 'Your layouts did not load',
      body: 'Check your connection, then try again.',
      retry: 'Try again',
    },
    empty: {
      title: 'No layouts yet',
      body: 'The sample is a finished shot to take apart. A layout is kept from the first change you make to it.',
    },
    count: (held: number, limit: number) => `${held} of ${limit}`,
    full: (limit: number) => `You have ${limit} layouts, the most one account keeps. Delete one to start another.`,
    facts: ({ subjects, shots }: { subjects: number; shots: number }) =>
      `${subjects} ${subjects === 1 ? 'subject' : 'subjects'} · ${shots} ${shots === 1 ? 'shot' : 'shots'}`,
    edited: {
      now: 'Edited just now',
      minutes: (n: number) => `Edited ${n} ${n === 1 ? 'minute' : 'minutes'} ago`,
      hours: (n: number) => `Edited ${n} ${n === 1 ? 'hour' : 'hours'} ago`,
      days: (n: number) => `Edited ${n} ${n === 1 ? 'day' : 'days'} ago`,
      date: (date: string) => `Edited ${date}`,
    },
    rename: (title: string) => `Rename ${title}`,
    nameLabel: 'Name',
    save: 'Save',
    cancel: 'Cancel',
    nameProblems: {
      empty: 'Give the layout a name.',
      tooLong: (max: number) => `A name is ${max} characters at most.`,
      notPlain: 'A name is plain text, without < or >.',
    },
    renamed: (title: string) => `Renamed to ${title}`,
    renameFailed: 'The name was not saved. Try again.',
    /** The server turned the name itself down: said in the list's words, not the route's. */
    renameRefused: (max: number) => `That name was not accepted. Use plain text, ${max} characters at most.`,
    /** Turned down for something that is not the name: trying again would not help. */
    renameNotPossible: 'This layout could not be renamed.',
    gone: 'This layout is no longer here.',
    remove: (title: string) => `Delete ${title}`,
    removeConfirm: {
      title: (title: string) => `Delete “${title}”?`,
      message: 'The layout and its saved versions are deleted. This can’t be undone. Clips you have downloaded are yours to keep.',
      confirm: 'Delete layout',
      cancel: 'Keep it',
    },
    removed: (title: string) => `Deleted ${title}`,
    removeFailed: 'The layout was not deleted. Try again.',
  },

  openFailed: {
    title: 'The layout did not open',
    body: 'Check your connection, then try again.',
    retry: 'Try again',
  },
  /** The layout uses something added to the studio after this page was opened. Draft: not yet read by the owner. */
  outdated: {
    title: 'Reload to open this layout',
    body: 'Layout Studio has been updated since you opened this page, and this layout uses something new. It is saved as it is.',
    reload: 'Reload the page',
  },

  library: {
    title: 'Add to the scene',
    group: 'Kind',
    groups: {
      people: 'People',
      animals: 'Animals',
      vehicles: 'Vehicles',
      furniture: 'Furniture',
      props: 'Props',
      shapes: 'Shapes',
      sets: 'Sets',
      effects: 'Effects',
    },
    search: 'Search',
    none: 'Nothing by that name.',
    noSet: 'No set',
    armed: (name: string) => `Click the ground to add ${name}.`,
    placeInView: 'Add it in the middle of the view',
    /** An effect, with one subject selected: it follows them. */
    putOn: (name: string) => `Put it on ${name}`,
    cancel: 'Cancel',
  },

  sound: {
    title: 'Sound',
    about: 'Lines, sounds and music go into the prompt. The clip itself is silent.',
    kinds: { line: 'Line', sound: 'Sound', music: 'Music' },
    /** A cue's name: "Line at 3 s". */
    cue: (kind: string, at: number) => `${kind} at ${at} s`,
    line: 'What they say',
    heard: 'What is heard',
    by: 'Who says it',
    voiceOver: 'A voice over',
    delivery: 'How they say it',
    at: 'Starts at (s)',
    soundLength: 'Length (s), 0 for a moment',
    musicLength: 'Length (s), 0 to the end',
    goTo: 'Go to it',
    remove: 'Remove',
    cancel: 'Cancel',
    addIt: 'Add',
    add: { line: 'Add a line', sound: 'Add a sound', music: 'Add music' },
    write: { line: 'What do they say?', sound: 'What is heard?', music: 'What music plays?' },
  },
  light: {
    title: 'Light',
    about: 'Seen here and written into the prompt. The clip itself stays evenly lit.',
    time: 'Time of day',
    times: {
      day: 'Day',
      goldenHour: 'Golden hour',
      night: 'Night',
      interiorWarm: 'Indoors, warm',
      interiorCool: 'Indoors, cool',
      club: 'Club',
      middaySky: 'Midday, open sky',
      goldenHourSky: 'Golden hour, open sky',
      blueHourSky: 'Blue hour, open sky',
    } as Record<LightingPresetId, string>,
    from: 'Light from',
    notSet: 'Not chosen',
    sides: {
      front: 'The camera',
      front_left: 'Camera side, left',
      left: 'The left',
      back_left: 'Behind, left',
      back: 'Behind them',
      back_right: 'Behind, right',
      right: 'The right',
      front_right: 'Camera side, right',
    } as Record<LayoutLightSide, string>,
    height: 'Height (degrees)',
    colour: 'Colour',
    presetColour: 'As the time of day',
    ownColour: (hex: string) => `Its own (${hex})`,
    colours: { '#ffffff': 'White', '#ffd9a0': 'Warm', '#9fb6d8': 'Cool', '#e5484d': 'Red', '#3b82f6': 'Blue', '#d6409f': 'Pink', '#46a758': 'Green' } as Record<string, string>,
    lamp: (number: number) => `Lamp ${number}`,
    addLamp: 'Add a lamp',
    removeLamp: (number: number) => `Remove lamp ${number}`,
    level: 'Strength',
    levels: { '0.3': 'Dim', '0.6': 'Medium', '1': 'Strong' } as Record<string, string>,
    on: 'Moves with',
    onNothing: 'Nothing',
    /** Side by side in a narrow column, so the metres are said with the third. */
    x: 'Left / right',
    y: 'Height (m)',
    z: 'Forward / back',
  },
  looks: {
    title: 'Looks',
    about: 'How they look in the finished video. It goes into the prompt; the shapes here stay plain.',
    select: 'Select a person or a thing to say how it looks.',
    place: 'The place',
    /** The place, inside a sentence. */
    thePlace: 'the place',
    inWords: 'In words',
    hint: 'Red raincoat, black bag',
    placeHint: 'Wet street, neon signs',
    choose: 'Choose a picture',
    change: 'Change',
    takeOut: 'Take out',
    /** Of an id that gives the creator no picture to send, whatever the reason. */
    notThere: 'This picture cannot be used. Choose another.',
    pictureOf: (name: string) => `The picture for ${name}`,
    picker: {
      title: (name: string) => `A picture for ${name}`,
      about: 'Your finished pictures, newest first.',
      unnamed: 'A picture',
      none: 'You have no finished pictures yet.',
      loading: 'Loading your pictures',
      more: 'Load more',
      failed: 'Could not load your pictures. Try again',
      close: 'Close',
    },
  },
  /** The controls of open ground, a room and a corridor. */
  stage: {
    title: 'Stage',
    widthM: 'Wide (m)',
    depthM: 'Long (m)',
    heightM: 'Ceiling (m)',
    surface: 'Surface',
    backdrop: 'Beyond the edge',
    surfaces: {
      grass: 'Grass',
      sand: 'Sand',
      snow: 'Snow',
      ice: 'Ice',
      water: 'Water',
      dirt: 'Dirt',
      rock: 'Rock',
      asphalt: 'Asphalt',
      concrete: 'Concrete',
      wood: 'Wood',
      white: 'White',
    },
    backdrops: { none: 'Nothing', hills: 'Hills', mountains: 'Mountains', city: 'A city', trees: 'Trees' },
  },

  /** The controls of a crowd. */
  crowd: {
    count: 'How many people',
    arrangement: 'How they stand',
    widthM: 'Wide (m)',
    depthM: 'Deep (m)',
    doing: 'What they do',
    arrangements: { block: 'Close together', rows: 'In rows', ring: 'In a ring', line: 'In a line', scattered: 'Scattered' },
    doings: { stand: 'Stand', cheer: 'Cheer', clap: 'Clap', dance: 'Dance', sit: 'Sit', kneel: 'Kneel' },
  },

  inspector: {
    title: 'Selected',
    nothing: 'Select something in the scene to change it.',
    several: (count: number) => `${count} things selected`,
    name: 'Name',
    namePlaceholder: 'A name the video prompt can use',
    colour: 'Colour',
    x: 'Left / right (m)',
    z: 'Forward / back (m)',
    y: 'Height (m)',
    facing: 'Facing',
    facingDegrees: 'Facing (degrees)',
    facingValue: (degrees: number) => `${degrees} degrees`,
    size: 'Size',
    heightM: 'How tall (m)',
    widthM: 'How wide (m)',
    lengthM: 'How long (m)',
    move: 'Move',
    turn: 'Turn',
    gizmo: 'Dragging in the view',
    colours: {
      red: 'Red',
      blue: 'Blue',
      green: 'Green',
      yellow: 'Yellow',
      purple: 'Purple',
      teal: 'Teal',
      orange: 'Orange',
      pink: 'Pink',
    } as Record<string, string>,
    toGround: 'Rest on the ground',
    duplicate: 'Duplicate',
    remove: 'Remove',
    set: 'The set is changed under Sets.',
    /** When a subject is in the shot. Written by us and not yet read by the owner. */
    appears: 'Appears at (s)',
    goes: 'Disappears at (s)',
    fadeIn: 'Fades in over (s)',
    fadeOut: 'Fades out over (s)',
    comesAndGoes: (times: number) => `Appears ${times} times in this shot.`,
    alwaysThere: 'Keep in the whole shot',
  },

  /** An effect's fields, in the panel a subject's are in. Written by us and not yet read by the owner. */
  effect: {
    starts: 'Starts at (s)',
    lasts: 'Lasts (s)',
    untilEnd: 'Runs to the end of the shot.',
    height: 'Height (m)',
    width: 'Width (m)',
    thickness: 'Thickness (m)',
    colour: 'Colour',
    families: { hot: 'Orange', energy: 'Cyan', air: 'White', earth: 'Brown' },
    strength: 'Strength',
    strengthValue: (percent: number) => `${percent} percent`,
    follows: 'Follows',
    ownPlace: 'Nobody, it stays in place',
    part: 'Where on them',
    parts: { feet: 'At the feet', middle: 'At the middle', head: 'At the head', front: 'In front of them' },
    /** Where a beam, a shot or a bolt goes. */
    goesTo: 'Goes to',
    aPlace: 'A place',
    /** For one that need not go anywhere: a flash points the way its holder faces, a bolt comes from the sky. */
    nowhere: 'Left to itself',
    toX: 'To: left / right (m)',
    toZ: 'To: forward / back (m)',
    toY: 'To: height (m)',
    onBlow: 'Put it on a blow',
    chooseBlow: 'Choose a blow',
    blow: (by: string, on: string, seconds: string) => `${by} hits ${on}, ${seconds} s`,
    weather: 'All round the camera.',
    /** The bars under the marks: every effect, and everyone who appears or disappears. */
    bars: 'Effects and entrances',
    bar: (name: string, from: string, to: string) => `${name}, ${from} to ${to} s`,
    noMarks: 'An effect has no marks. Its times are in the panel.',
    /** The same on the Shoot step, whose panel is of marks and the camera. */
    noMarksHere: 'An effect has no marks. Its times are in the panel of the Stage step.',
  },

  face: {
    title: 'Expression',
    choose: 'Choose',
    set: 'Set now',
    list: 'Expressions in this scene',
    none: 'Pick an expression and set it where the playhead is. It lasts until the next one.',
    beat: (seconds: string, name: string) => `${seconds} s · ${name}`,
    goTo: (seconds: string, name: string) => `Go to ${seconds} s · ${name}`,
    remove: (seconds: string, name: string) => `Remove ${name} at ${seconds} s`,
    /** For a person whose head is a plain ball. */
    give: 'Give them a face',
    giveNote: 'For expressions. They keep their marks and lines.',
  },

  shoot: {
    shotTitle: 'Shot',
    length: 'Length (s)',
    shape: 'Shape',
    cameraTitle: 'Camera',
    lens: 'Lens',
    lensValue: (mm: number) => `${mm} mm`,
    lensNone: 'No lens set',
    lensSetsAll: 'The camera changes lens during this shot. Choosing a lens here sets it for the whole shot.',
    frame: 'Frame',
    frameOf: (name: string) => `Framing ${name}`,
    cameraMove: 'Camera move',
    cameraMoveInCut: 'Camera move, in this cut',
    cameraPath: 'Between keys',
    cameraPaths: { flow: 'Flows through', stops: 'Stops at each key' },
    choose: 'Choose',
    apply: 'Apply',
    cameraHere: 'Put the camera where this view is',
    subjectTitle: 'Movement',
    motion: 'Action',
    addMark: 'Add a mark here',
    addKey: 'Add a camera key here',
    markTool: 'Place marks by clicking the ground',
    markTitle: 'Selected mark',
    keyTitle: 'Selected camera key',
    markTime: 'Time (s)',
    markGait: 'How they get there',
    removeMark: 'Remove this mark',
    removeKey: 'Remove this key',
    needsSubject: 'Select a person or a thing to give it marks.',
  },

  lane: {
    label: (name: string) => `Marks of ${name}`,
    camera: 'Camera keys',
    empty: 'Select a person, a thing or the camera to see its marks here.',
    none: 'No marks yet.',
    mark: (seconds: string) => `Mark at ${seconds} s`,
    key: (seconds: string) => `Camera key at ${seconds} s`,
  },

  /** The readout of a transform the keyboard is holding (G, R, S). */
  hold: {
    kinds: { move: 'Move', turn: 'Turn', size: 'Size' },
    axes: { x: 'X', y: 'Y', z: 'Z' },
    along: (axis: string) => `along ${axis}`,
    typing: (typed: string) => `Typed ${typed}`,
    hint: 'Enter or click to keep · Esc or right-click to put back',
    moveHint: 'X, Y, Z for one axis · type a number · Ctrl or ⌘ for whole steps',
    turnHint: 'Type degrees · Ctrl or ⌘ for 5° steps',
    sizeHint: 'Type a factor · Ctrl or ⌘ for steps of 0.1',
    sizeShapeHint: 'X, Y, Z for one side · type a factor · Ctrl or ⌘ for steps of 0.1',
    /** For the live region, when a hold begins. */
    began: { move: 'Moving. Move the pointer, or type metres.', turn: 'Turning. Move the pointer, or type degrees.', size: 'Sizing. Move the pointer, or type a factor.' },
    cancelled: 'Put back.',
    crowdSize: 'A crowd has no size to hold. Its panel has how many people it is, how wide and how deep.',
  },

  help: {
    open: 'Help',
    title: 'Layout Studio',
    close: 'Close',
    intro:
      'Block a shot in grey: where people and things stand, how they move, and how the camera moves. A video model follows the layout clip for camera, positions and timing, and takes the look from your prompt and pictures.',
    shortcutsTitle: 'Keys',
    shortcuts: [
      { keys: 'Space or K', does: 'Play or pause' },
      { keys: '← →', does: 'Back or forward one frame' },
      { keys: 'Shift ← →', does: 'Back or forward one second' },
      { keys: '↑ ↓', does: 'Next or last mark or camera key' },
      { keys: 'Home, End', does: 'Start or end of the shot' },
      { keys: 'I', does: 'Add a mark, or a camera key, at the playhead' },
      { keys: 'M', does: 'Place marks by clicking the ground' },
      { keys: '1, 2, 3', does: 'Stage, Shoot or Deliver' },
      { keys: 'G, R, S', does: 'Move, turn or size what is selected with the pointer' },
      { keys: 'then X, Y, Z', does: 'Hold a move to one axis, or size one side of a shape. Y is up' },
      { keys: 'then a number', does: 'Go exactly that far: metres, degrees, or times the size' },
      { keys: 'then Ctrl or ⌘', does: 'Whole steps. With Shift, tenths' },
      { keys: 'Enter or click', does: 'Keep it. Esc or right-click puts it back' },
      { keys: 'Alt + G, R, S', does: 'Back to the middle, to facing 0, or to its own size' },
      { keys: 'A', does: 'Select everything. Alt + A, nothing. Ctrl or ⌘ + I, the rest' },
      { keys: 'H', does: 'Hide what is selected in the free view. Shift + H, the rest. Alt + H shows all' },
      { keys: 'Shift + D', does: 'Duplicate and move the copy' },
      { keys: 'Ctrl or ⌘ + D', does: 'Duplicate a step aside' },
      { keys: 'X or Delete', does: 'Remove what is selected' },
      { keys: 'Shift + A', does: 'Search what to add' },
      { keys: 'F2', does: 'Rename what is selected' },
      { keys: 'C or pad 0', does: 'Camera or free view' },
      { keys: 'Pad 1, 3, 7', does: 'Look from the front, the right or the top. With Ctrl, the far side' },
      { keys: 'Pad 4 6 8 2', does: 'Turn the view a step. Pad 9, to the other side. + and −, closer and farther' },
      { keys: '. or pad .', does: 'Fit the selection, or everything, in the view' },
      { keys: 'Middle drag', does: 'Turn the view. With Shift, slide it. Wheel zooms' },
      { keys: 'Ctrl or ⌘ + Z', does: 'Undo. With Shift, redo' },
      { keys: 'Ctrl or ⌘ + S', does: 'Save now' },
      { keys: 'Esc', does: 'Put down the tool, then the selection' },
      { keys: '?', does: 'Help' },
    ],
    creditTitle: 'Credits',
    /** The credit the vendored engine's licence asks for. The only place its name is shown. */
    credit: 'The 3D engine is based on Blockout by Sam Wasserman (wassermanproductions.com), used under the Apache License 2.0.',
  },
} as const;

/** What an edit is called, in the live region, in a toast and after "Undid" and "Redid". */
export const LAYOUT_STUDIO_EDITS = {
  shotNotes: 'Changed what happens in the shot',
  placed: (name: string) => `Added ${name}`,
  moved: (name: string) => `Moved ${name}`,
  movedSeveral: (count: number) => `Moved ${count} things`,
  resizedSeveral: (count: number) => `Resized ${count} things`,
  duplicatedSeveral: (count: number) => `Duplicated ${count} things`,
  turned: (name: string) => `Turned ${name}`,
  resized: (name: string) => `Resized ${name}`,
  removed: (name: string) => `Removed ${name}`,
  removedSeveral: (count: number) => `Removed ${count} things`,
  /** After either of those two, where more went than what was selected: "Removed JUNE, with 2 lines they say". */
  removedWith: (removed: string, lines: number, lamps: number, effects = 0) => {
    const gone = [
      lines > 0 ? `${lines} ${lines === 1 ? 'line' : 'lines'} they say` : '',
      lamps > 0 ? `${lamps} ${lamps === 1 ? 'lamp' : 'lamps'} on them` : '',
      effects > 0 ? `${effects} ${effects === 1 ? 'effect' : 'effects'} on them` : '',
    ].filter(Boolean);
    return gone.length > 0 ? `${removed}, with ${[gone.slice(0, -1).join(', '), gone.at(-1)].filter(Boolean).join(' and ')}` : removed;
  },
  duplicated: (name: string) => `Duplicated ${name}`,
  labelled: (name: string) => `Named ${name}`,
  unlabelled: (name: string) => `Removed the label of ${name}`,
  coloured: (name: string) => `Changed the colour of ${name}`,
  setChanged: 'Changed the set',
  lightChanged: 'Changed the light',
  lampAdded: 'Added a lamp',
  soundChanged: 'Changed what is heard',
  lookChanged: (name: string) => `Changed how ${name} looks`,
  weatherAlready: (weather: string) => `${weather} is in the scene already.`,
  /** After an edit that gave an effect a time or a place of its own. */
  offItsBlow: (edited: string) => `${edited}. It is on no blow now.`,
  /** After an edit that changed a fight, for the effects that were on its blows: what went, and what moved. */
  withBlows: (edited: string, gone: readonly string[], moved: readonly string[]) => {
    const names = (all: readonly string[]) => (all.length > 2 ? `${all.length} effects` : all.join(' and '));
    const told = [
      ...(gone.length > 0 ? [`${names(gone)} went with ${gone.length > 1 ? 'their blows' : 'its blow'}`] : []),
      ...(moved.length > 0 ? [`${names(moved)} moved with ${moved.length > 1 ? 'their blows' : 'its blow'}`] : []),
    ];
    return told.length > 0 ? `${[edited, ...told].join('. ')}.` : edited;
  },
  effectPutOn: (effect: string, name: string) => `Added ${effect} on ${name}`,
  effectChanged: (effect: string) => `Changed ${effect}`,
  presenceChanged: (name: string) => `Changed when ${name} is there`,
  alwaysThere: (name: string) => `${name} is there the whole shot`,
  crowdChanged: (name: string) => `Changed ${name}`,
  markAdded: (name: string) => `Added a mark for ${name}`,
  /** I, or "Add a mark here", at a moment that has one: it is left as it is, with how they get there and how long they wait. */
  markAlreadyHere: (name: string) => `${name} has a mark at this moment already.`,
  cameraKeyAlreadyHere: 'The camera has a key at this moment already.',
  markChanged: (name: string) => `Changed a mark of ${name}`,
  markRemoved: (name: string) => `Removed a mark of ${name}`,
  faceSet: (expression: string, name: string, seconds: number) => `${expression} for ${name} at ${seconds} s`,
  faceGiven: (name: string) => `${name} has a face now`,
  /** Another body has other arms: a blow of a fight set before can end short of the one it is aimed at. */
  faceGivenAndMisses: (name: string, blows: number) =>
    `${name} has a face now. ${blows === 1 ? 'One blow of the fight misses' : `${blows} blows of the fight miss`} now: ask the assistant to set the fight again.`,
  faceRemoved: (expression: string, name: string) => `Removed ${expression} from ${name}`,
  motionApplied: (motion: string, name: string) => `${name}: ${motion}`,
  cameraMoved: 'Moved the camera',
  cameraKeyAdded: 'Added a camera key',
  cameraKeyChanged: 'Changed a camera key',
  cameraKeyRemoved: 'Removed a camera key',
  cameraPath: (path: 'flow' | 'stops') => (path === 'flow' ? 'The camera flows through its keys' : 'The camera stops at each key'),
  cameraMoveApplied: (move: string) => `Camera move: ${move}`,
  framed: (size: string, name: string) => `Framed ${name}: ${size}`,
  framedAndLetGo: (size: string, name: string, followed: string) => `Framed ${name}: ${size}. The camera no longer follows ${followed}.`,
  lensChanged: (mm: number) => `Lens ${mm} mm`,
  shotLength: (seconds: number) => `Shot length ${seconds} s`,
  shotShape: (aspect: string) => `Shot shape ${aspect}`,
  undid: (label: string) => `Undid: ${label}`,
  redid: (label: string) => `Redid: ${label}`,
  /** A change the layout's rules turned down. `reason` is the rule's own sentence. */
  refused: (reason: string) => `That change can't be made: ${reason}`,
  nothingSelected: 'Select something first.',
  /** A key or a button pressed while the view's handles have something by the pointer. */
  letGoFirst: 'Let go of what you are dragging first.',
  needsPerson: 'Select a person first.',
  needsView: 'The 3D view is not running, so the camera has no place to be put.',
  needsSubject: 'Add someone or something to the scene first.',
  camera: 'the camera',
} as const;

/** What a screen reader hears for the scrubber's position: "2.4 seconds of 7". */
export function scrubberValueText(time: number, duration: number): string {
  const round = (value: number): string => String(Math.round(value * 10) / 10);
  return `${round(time)} seconds of ${round(duration)}`;
}

/** The timeline's readout: "00:02.4 / 00:07.0". */
export function timecodeReadout(time: number, duration: number): string {
  return `${formatTimecode(time)} / ${formatTimecode(duration)}`;
}

/** What a creator can do about a layout that is not stored. */
export type LayoutSaveNoticeAction = 'loadNewer' | 'keepMine' | 'saveAgain';

export interface LayoutSaveNoticeWords {
  tone: 'warning' | 'danger';
  title: string;
  body: string | undefined;
  actions: LayoutSaveNoticeAction[];
}

type SaveStanding = {
  saveState: 'local' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict';
  saveProblem: { kind: 'failed' } | { kind: 'missing' } | { kind: 'refused'; code: string | null; message: string } | null;
};

/**
 * What is said over the view of a layout that is not stored, and what is offered: null while
 * there is nothing to say (a save that only failed is the bar's "Not saved" and "Save again").
 * A save is offered again only where the same save could go through: the server refused it for
 * room, which deleting another layout makes, not for the document itself.
 */
export function layoutSaveNotice(standing: SaveStanding, newer: 'idle' | 'loading' | 'failed'): LayoutSaveNoticeWords | null {
  const words = LAYOUT_STUDIO_WORDS.saveProblems;
  const problem = standing.saveProblem;
  if (standing.saveState === 'conflict') {
    // What went wrong with the choice last made, if anything: the copy, or loading the newer version.
    let body: string | undefined;
    if (problem?.kind === 'refused') {
      body =
        problem.code === 'LAYOUT_LIMIT_REACHED'
          ? words.copyAtLimit
          : problem.code === 'LAYOUT_STORAGE_FULL'
            ? words.copyStorageFull
            : words.copyRefused(problem.message);
    } else if (problem) body = words.copyFailed;
    else if (newer === 'failed') body = words.newerFailed;
    return { tone: 'warning', title: LAYOUT_STUDIO_WORDS.changedElsewhere.title, body, actions: ['loadNewer', 'keepMine'] };
  }
  if (standing.saveState !== 'failed' || !problem || problem.kind === 'failed') return null;
  if (problem.kind === 'missing') return { tone: 'warning', ...words.deleted, actions: ['keepMine'] };
  if (problem.code === 'LAYOUT_STORAGE_FULL') return { tone: 'danger', ...words.storageFull, actions: ['saveAgain'] };
  if (problem.code === 'LAYOUT_LIMIT_REACHED') return { tone: 'danger', ...words.layoutLimit, actions: ['saveAgain'] };
  if (problem.code === 'LAYOUT_TOO_LARGE') return { tone: 'danger', ...words.tooLarge, actions: [] };
  return { tone: 'danger', title: words.refused.title, body: problem.message || undefined, actions: [] };
}
