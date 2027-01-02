/**
 * The ordinary words our storyboards are written in, gathered from the prompts and scripts of the Manga to anime films so
 * far (2027-01-02): none of them is taken for somebody's name by itself, however it is written. A sentence begins with a
 * large letter, so with a hero called "All Thunder" on the pages, "All the glass bursts" was filmed as that hero bursting
 * (review of PR 1254).
 */
export const STORYBOARD_WORDS: ReadonlySet<string> = new Set(`
  about above accents account accounts ace across act action actions actor actors acts ad add added address adds adjectives adult adults advantage after again
  against age agent agree agrees ahead aim aimed air aliases alike alive all alley allowed ally almost alone along alongside aloud already also although
  always am amber ambience ambient amid among amused an anchors ancient and anew angel angle angled angles angular animated animation animators anime ankle
  ankles another answer answered answers any anybody anyone anything anywhere apart ape appear appearance appears approach april apron arc arched archer
  arches architecture archive are area areas argue arm armor armour arms around arrive arrives arrow art article artist artists arts as ash ashes aside ask
  asked asking asks asphalt assassin assertive asset assets assured at athletic atmosphere attached attacks attic audio august aunt aura autumn avenue
  avoidances await awake away axe baby back background backgrounds backs backward backwards badly baggy balance balcony bald ball balloon ballooning balloons
  bam ban band bandage bandages banded bandit bands banned banner bar bare bared barely basement bat battle be beam beams bear beard bearded bears beast beat
  beaten beats because become becomes been beetle before begin begins begun behind being bell belly belong belongs below belt bend bending bends beneath bent
  beside besides best better bettered between beyond big bigger biggest bike billowing bindings bird bite biting black blacks blade blades blank blast blasts
  bleeding bleeds blinding blink block blocked blocks blond blonde blood bloom blooming blots blow blown blows blue blunt blur blurred boat bodies body
  boiling boils bold bolt bolts bomb bone bones boom booming boot boots border borders bored boss both bottle bottom bounces bound bounds bow bowed boxed
  boxer boy braced braces bracket brackets braid braids brakes braking branch branches brand brawler break breaking breaks breath breathes breathing breaths
  breathy brick bricks bridge brief bright brighter brightest brightness brilliant brings broad broke broken brother brought brow brown brows brunette brush
  brushes brutal bubbles bubbling buckle buckles budget build building buildings bulges bull bullet bullets bun buried burn burned burning burns burst
  bursting bursts bus buses bush bushes but butler butterfly button buttons by cable call called calls calm came camera cameras can cannon cannot canted
  canvas canyon cap cape capitals captain caption captions captive car carefully carried carries carry cars cartoon case cast casting castle cat catch catches
  caught cause caused causes caves ceiling cel cell cellar cells center central chain chair challenger champion change changed changes changing chants
  character characters charge charged charges charging chase check checked checks cheek cheekbone cheeks cheerful chest chief child children chimney chin chip
  chips choice choke choked chokes choose choreography chose chosen chuckle chunks churning cinder cinders cinema cinematic circle circles circling city
  clamped clamps clap claps clarity clash clasp clasped clattering clause clauses claw clawed claws clean cleaner clear clearly clenched clenches clerk click
  clicks cliff cliffs climax climb climbs clip clips cloak clock close closed closely closeness closer closes closing cloth clothes clothing cloud clouds club
  coat cocked code coiled coin cold collapse collapses collapsing collar colonel color column columns come comes comic coming comma commander commands
  commentary compact comparison compiled compiler completely composed composited composition compression concentric concept concise concrete confident
  connected consistency consistent constraints contact contacts content context continue continues continuity continuous contour contours contrast control
  controls converging cook cool copy core corner corners corpse corridor costume cotton could count counted counter counts courier courtyard cousin cover
  covered covers cow crab crack cracked cracking crackling cracks cranes crap crash crashes crashing crater craters crawling crawls creak creaking crease
  creased creases creator creature creep creeping creeps crew cries crimson crisp cross crossed crosses crossing crossover crouch crouched crouches crouching
  crow crowd crowded crown cruelly crumble crumbles crushed cry cue cues cuff cuffed curb curious curl curled curling curls current curtain curve curved cut
  cuts cutting cyan dagger damp dangerous dark darker darkness darting darts data daughter dawn dawns day daylight days dead death debris decide decides
  decision deck deep deeper deer default delete deliberate delighted deliver delivery delta demon demons dense dented dependencies depth depths descending
  describe described describes description descriptive desert design designed designer detail detailed details devil diagonal dialogue did dies differ
  different differently digs direct directed direction directions directly director dirt dirty disagree disaster disc dish displacement dissolves distance
  distant distinct district dives do dock doctor dodge dodged dodges does dog doing done door doors doorways dot double doubles down downward dozens drag
  dragged dragging dragon drags drain drainage drains draught draw drawing drawings drawl drawn draws dressed drew dries drift drifting drifts drive driven
  driver drives driving drone drop dropped dropping drops drum dry duck ducking ducks dull dune dunes dungeon duration dusk dust dusty dwarf dynamic dynamics
  each eagle ear early ears earth east eat edge edged edges edit edited editor edits effect effects effort efforts eight eighteen eighty either elbow elbowed
  elbows elder elderly electric element elephant elf elite else elsewhere ember embers emblem emit emotion emphasis empty en enabled end ended ending ends
  enemy energy engine enhancer enlarged enormous enough enters entire entrance entry environment epic epoch equal equally equipment er error eternal even
  evening event events ever every everybody everyday everyone everything everywhere evidence evil exact exactly example examples except exchange exclusion
  exclusions expands expansion explicit explicitly explode explodes exploding explosion explosions explosive export expression expressions extended extends
  extra extreme eye eyebrows eyed eyelashes eyepatch eyes face faced faces facial facing fact facts fade fades fading failed fails faint fair fairy faith fall
  fallen falling falls false family fan fang fangs fans far farmer farther fast faster fastest father fault faults feather feathers feature feel feeling feels
  felt fence few fewer fewest field fields fierce fifteen fifth fight fighter fighters fighting fights figure figures file files fill filled filling fills
  film filmed films final find finds fine finger fingers fingertip fingertips finish finished finishes fire fired fires first fish fisheye fist fists fit fits
  fitted five fixed flame flames flare flares flaring flash flashes flashing flat flaws flecks flexing flick flicking flicks flies flight fling flips floating
  floats flood floods floor floors flower flowing flung flurry fly flying foam focal focus focused fog foggy fold folded folding folds follow followed
  following follows font foot footbridge footsteps footwear for force forearm forearms foreground forehead foreshortening forest forked form format former
  forms fortress forty forward found four fourth fox fractionally fractured fragments frame framed frames framing franchise frayed freckles free freeze
  freezes friend friendly fringe frog from front frontal frost frozen full fully function fur furious furrows further fury ga gains gale game gap gaps garden
  gardens garment gasp gate gatehouse gather gathered gave gaze general generate generated generates generation generic geography gesture get gets ghost
  ghosts giant girl gist give given gives giving glance glare glaring glass glasses glassy gleam glides gliding glint glinting glittering gloom glossy glove
  gloves glow glowing glows go goat goblin god goes goggles going gold golden gone gong good gorilla grab grace grade gradient grain grammar grand grandfather
  grandma grandmother grandpa graphic grapple grapples grass grate grates grave gravel gray great green grenade grey grid grin grinding grinds grinning grins
  grip grips grit groan groaning groans groove ground grounding group groups grow growing growl growling growls grown grows gruesome grunt grunting grunts
  guard guardian guess guessed guidance guide guides gun gunman gust had hail hair haired half hall halves hammer hammering hand handle handles hands hanging
  happen happened happens happy harbor harbour hard hardens harder hardest hardly harm has hat hatching hauls have hawk haze he head headbutt headline healed
  heals heap heaped hear heard hears heart heartbeat heave heaves heavy heel heels height helmet helps hem hems hen her here hero heroine hers herself hidden
  hiding high higher highlights highway hill hilt him himself hinges hip hips his hiss hissing hit hits hitting hoarse hold holding holds hole holes holy
  honestly hood hook hooked hope hopping hops horizon horn horned horns horse hostage hot house how however huge hugs hum human humming hunched hundred
  hundreds hungry hunter hurled hurls hurry hurt husband ice icicle icicles idea identity if ignore image images impact imperative important impossibly
  impressed in included incoming index indexes ing initials ink inner input insect insects inside instant instead instruction instructions instruments intact
  intense intent interception into intricate invent invented invents invisible inward inwards iris irises iron irregular is it item items iteration its itself
  ivory jab jacket jagged jammed jaw jaws jerk jerked jerking jerks job joined joins joint joke jolt jolting jolts joy joyful jump jumped jumping jumps june
  just keep keeping keeps kept key kick kicked kicks kid killer kimono kind king kneads knee kneed kneeling kneels knees knew knife knight knock knocked
  knocks knot knots knotted know knowing known knows knuckles label labeled labels lacquer lad ladder lady laid lake lamp lamps lance land landed landing
  lands landscape lane language large lashes lass last lasts late later laugh laughing laughs launch lava layered layers layout layouts lays lazy lead leader
  leads leaf lean leaning leans leap leaps least leave leaves leaving left leg legs length lengths lens lenses leopard less let lets letter lettered lettering
  letters level lever licking lid lids lie lies lieutenant life lift lifted lifting lifts light lightest lighting lightly lightning lights like liked likely
  likeness lilac lily limb limbs limit limp line lines linework lingers links lion lip lips list listed lists lit literal litter little live lively lizard
  loaf location lock locked locks logo logos long longer longest look looked looking looks looping loops loose lord lose loses lost loud louder low lower
  lowered luminous lunge lunges ly lying machine made mage magma maid main major make makes making man manga manner many map march mark marked market markings
  marks marsh martial mask masonry mass master match matched material materials matte matter matters may me meadow mean meaning means measured medium meet
  meeting meets mega melt melts member members memo memory men mention merchant mermaid message messenger messy metal middle midnight might mind mine miner
  mirror misread misreads miss missed misses missing mist mistake mister mistress mix mixed mocking mode model models modern modifier moment moments monk
  monkey monster monstrous mood moon more morning most mostly moth mother motion motionless mound mountain mouse moustache mouth mouths move moved movement
  movements moves moving much mud muddy multilingual multiple muscular music must muted my nail nails name named names naming nape narrative narrow narrowed
  narrowing narrows native natural navy near nearer nearest nearly neck neckline need needed needs negation negative negatives neither nephew never new next
  niece night nine ninja no nobody noise none noon nor normal north nose not note noted notes nothing nouns now nowhere nth nudity null number numbered
  numbers nurse object objects oblique ocean octopus of off office officer official often ogre old ominous on once one ones only onto open opened opening
  opens operator opponent option optional options or orange orbit order ordinary original orphan other others otherwise our ours out outcome outdoors outer
  outfit outfits outlaw outlines output outside outstretched outward outwards over overall overcast overhead overshoot overview owed owl own owner owns ox
  pace pacing pad padding page pages pain paint painted pair pairs palace pale palette palm palms pan pane panel paneled panels panes panning pans paper
  paragraph parameter paraphrase parentheses park parries parry parse parsed part parted particles partly parts pass passage passed passes passing past patch
  patches path patient patter pattering pattern pause pauses paved pavement paving pea pearl pebble pebbles pedestrian peeling pencil people per perfect
  perfectly person perspective petals phone photo photograph photographed photographer photography phrase phrasing physical physics pi pick picked picks
  picture pictures piece pieces pier pierce pierces piercing pig pillar pillars pilot pin pink pipe pirate pistol pit pitch pitched pitches pivots place
  placed placement places plain plainly plan plane plank planks planned planner plans planted plants plasma plate plates platform playbooks played playful
  plays plaza pleased plot plough ploughing plum plunges plus point pointed pointing points polish polished ponytail popping pores portrait pose poses
  position positionally positive positively post poster posters pouring pours pow power powerfully powers precise precision premium present pressed presses
  pressing pressure prestige preview previous price priest primary prince princess print prisoner problem problems product production products professor
  profile projecting prompt prompts prone properties proportions props prose protector provider public published publishes puddle puddles puffs pull pulled
  pulling pulls pulse pumping punch punched punches punching punctuation pupil pupils pure purple push pushed pushes pushing put puts quality quarter queen
  question quick quiet quite quotation quote quoted quotes race races racing raft rage ragged rail railing railings rails railway rain raining rainy raised
  raises range rat rather ratio rattles rattling raven raw ray rays reach reached reaches reaching reacting reaction read readable reader readers reading
  readings reads ready real realism realistic really rear reason rebel recipe recoil recoiling record recruit recurring red reddens redesign redhead redirects
  reference references reflections refusal refused refuses regions register relates reliable remain remains remove render rendered rendering renders repair
  repeat repeated repeats replace replaced replacement replacements replaces request requests required resolution resolve resonant rest restate restyle result
  results return returns review reviewer reworded rewrite rewriter rewrites rewriting rhythm ribbon ribbons ribs rich richly rider rides ridge riding rifle
  right rim ring ringed ringing rings rip ripped ripping ripple ripples rippling rips rise rises rising rival river road roadside roadway roar roaring roars
  robe rock rocket rocks rods role roles roll rolled rolling rolls roof roofs rooftop rookie room rooster rooted rope rose rough roughly round route row rows
  rubble ruined ruins rule ruled rules rumble run runner running runs rush rushes rushing said sailor same samurai sand sandal sandals sash sashes satisfied
  saturated savage saw say saying says scale scales scar scarf scarred scars scatter scattered scattering scene scenes schema school schoolgirl scorch
  scorched scout scrambles scrap scrape scrapes scraping scratch scratches scream screams screen screws script scripts scuffing scythe scythes scything sea
  seam seat second seconds secret section sections secured see seems seen sees segment selected send sends senpai sensei sent sentence sentences separate
  sequence sergeant series serpent servant server service set sets setting settings settle settled settles settling setup seven seventh several sexual shade
  shading shadow shadowed shadows shake shakes shaking shall shallow shape shaped shapes shard shards share shared shares shark sharp sharpen sharpens sharply
  shatter shattered shattering shatters she sheath sheds sheep sheet sheeted sheets shell shield shift shifting shifts shin shine shines shining shins ship
  shirt shivers shock shoe shoes shoot shooting shoots shop short shorter shot shots should shoulder shoulders shout shouted shouting shouts shove shoves show
  showing shown shows shrine shrinking shrinks shudders shut side sides sideways sign signal signs silence silent silhouette silhouettes silver simple since
  single sink sinking sinks sir sister sit sits sitting six sixth sixty size sizes sketch skid skidded skidding skids skin skipping skirt skull skulls sky
  slab slabs slam slamming slams slant slanted slanting slap slapped slaps slash slashed slashes slayer sleeve sleeveless sleeves slice slices slid slide
  slides sliding slight slightly slip slipper slippers slipping slips slit slits sliver slivers slow slowly slows smacks small smaller smash smashed smear
  smeared smearing smears smile smiles smiling smirk smirking smith smoke smoking smooth snake snap snapping snaps sniper snouts snow snowy snug so soft
  softer softly soil soldier sole soles solid some somebody someone something somewhere son soon sorted sorts soul sound sounds source sources south space
  spaces spam spans spare spark sparkle sparkles sparks sparse spatter speak speaker speakers speaking speaks spear speech speed spelled spend spider spiked
  spikes spiking spiky spin spinning spins spirit spirits spitting splash splashes splinter splintering splinters split splits splitting spoke spoken spot
  spray sprays spread spreading spreads spring springs springy sprinter sprints spy square squat squats squeezed squirts stab stable stabs stacked stacks
  staff stage staggers stained staircase stairs stairway stamp stamping stamps stance stand standing stands star stare stares start starting startled starts
  state static station stay stays steady steam steel steep steepest steeply step stepped steps sticking still stillness stills stir stitching stomach stomp
  stomps stone stones stood stop stopped stopping stops stored storm story straight straightens strain strained straining strands stranger strapped streak
  streaked streaking streaks stream streaming streams street stretch stretched stretches strewn strictly stride strides strike strikes string strings strip
  stripes strips stroke strong stronger strongly struck structure structures stubble student studio stump stunt style subdued subject subjects subtitles such
  sucked sucks sudden suddenly suggestive suits sum summary summer sun sunk sunlight sunny super sure surface surfaces surges surprise surprised surrounding
  swallows swamp swan swap sweat sweep sweeping sweeps sweet swells swept swift swing swinging swings swishes switch sword swordsman swordswoman swung
  syllable syllables symbols system table tackle tackles tag tags tail tails take taken takes taking talk talking talks tall taller tan tank tanned target
  tattoo tattooed tattoos teacher team tear tearing tears teasing technique techniques teen teenage teenager teeth television tell tells template temple tempo
  ten tendons tense tenth tenths terrace terrible tests text texts texture textures than that the their theirs them themselves then there these they thick
  thief thigh thighs thin thing things think thinking thins third thirds thirty this those though thought thousands thread threat three threw throat through
  throw throwing thrown throws thrust thrusts thud thumb thumbs thump thunder ticking tide tied tier tiger tight tightening tightens tighter tile tiled tiles
  tilt tilted tilting tilts timber time timed timer times timing tiny tip tipped tips tired title titles to today toe toes together toggle tokens told
  tomorrow tone tonight too took tooth top torn torso total touch touches touching tousled toward towards tower towering towers town toy track tracking tracks
  trade trail trailing trails train trained traitor traits transition translate translated translucent travelling travels tree trees treetops trembling trench
  trickles tries trimmed troll trouser trousers truck true try ts tucked tumble tumbles tumbling tunnel turn turned turning turns turtle twelve twenty twice
  twin twist twisted twisting twists two twos type typed typography ultra unbanded unbroken unchanged uncle uncoils undamaged undefined under underpass
  undershirt underside understood uneven unfinished unfolding unhurried unhurt uniform units unknown unless unmarked unreliable unsaid unseen unspecified
  until untouched unusable up upload upon upper uppercut upright upside upturned upward upwards urban us use used user uses usual valley value values vampire
  vast vault verb verbatim verbs vermilion version vertical very vest veteran victim video view viewer views villain violent violet visible visual visually
  vivid voice voiced voices void volley voluminous waist wait waited waiter waiting waitress waits walk walked walking walks walkway wall walls wanted wants
  warden wardrobe warm warmth warrior was watching water wave waves wax way ways we weapon weapons wear wearer wears weathering weigh weight weightless
  weights well went were werewolf west wet whale what whatever wheel when where wherever whether which while whip whipping whips whirl whirling whirls whisper
  white who whoever whole whom whoosh whose why wide widening widens wider width wife wild will win wind window windows winds wing wings winner wins winter
  wipes wire wisps witch with within without witness wizard wolf wolves woman women wood word wording words work works world worm worn worse worst worth would
  wound wounds wow wrap wrapped wreck wreckage wrecked wrenches wrestler wrinkle wrinkled wrinkles wrist wrists write writer writers writes writing written
  wrong wrote years yellow yes yesterday yet you young younger your yourself youth zombie
`.trim().split(/\s+/));
