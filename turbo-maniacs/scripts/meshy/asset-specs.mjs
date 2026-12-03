// Turbo Maniacs — Meshy asset specifications (single source of truth).
//
// Every 3D model the game can load is declared here with its Meshy prompt,
// polygon budget and in-game fitting data. `generate.mjs` turns these into
// Meshy text-to-3D tasks; `build-manifest.mjs` turns the results into
// public/assets/manifest.json, which the game reads at runtime. Anything not
// generated yet stays `missing` in the manifest and the game falls back to a
// clearly labelled procedural placeholder.
//
// Art direction shared by every prompt (keep assets consistent):
const STYLE =
  'stylized cartoon 3D asset for an original arcade kart racing game, chunky exaggerated proportions, ' +
  'vibrant saturated colors, hand-painted stylized PBR textures, clean game-ready low-poly topology, ' +
  'isolated object, no background, no text, no logos, no base, no ground plane';

const TEX_STYLE = 'hand-painted stylized cartoon textures, vibrant saturated colors, soft painted highlights, no text, no logos';

/** @typedef {{ id:string, category:'characters'|'karts'|'environment'|'weapons', kind:string, priority:number,
 *  prompt:string, texturePrompt:string, polycount:number, pose?:'a-pose'|'t-pose', rig?:boolean,
 *  fit:{ axis:'height'|'length'|'max', size:number }, collider:'none'|'box'|'cylinder'|'sphere', theme?:string,
 *  textureSize:number }} AssetSpec */

/** @type {AssetSpec[]} */
export const ASSET_SPECS = [
  // ───────────────────────── Karts (chassis only; wheels are separate) ─────────────────────────
  kart('kart_nitro_jack', 1,
    'exaggerated hot rod go-kart chassis, glossy candy red painted metal body, big exposed chrome V8 engine at the back, two huge chrome exhaust pipes, flame details, low open cockpit with bucket seat and small steering wheel',
    'candy red glossy paint with orange flame decals, polished chrome engine and exhaust pipes, black leather seat'),
  kart('kart_luna_volt', 1,
    'sleek futuristic electric go-kart chassis, rounded aerodynamic electric blue body, glowing cyan light strips, battery pods, small rear spoiler, open cockpit with bucket seat and small steering wheel',
    'electric blue glossy paint, white panels, glowing cyan light strips, dark grey seat'),
  kart('kart_rocco', 2,
    'massive heavy monster go-kart chassis, bulky yellow armored body with steel roll cage, big front bull bar bumper, riveted plates, open cockpit with wide seat and small steering wheel',
    'bright yellow worn paint with black hazard stripes, scratched steel cage, dark seat'),
  kart('kart_gizmo', 2,
    'compact cute high-tech robot go-kart chassis, rounded white and teal body, antenna, small satellite dish, digital panel lights, open cockpit with small seat and steering wheel',
    'white glossy plastic with teal accents, small green and orange indicator lights, grey metal parts'),
  kart('kart_captain_fang', 2,
    'pirate ship go-kart chassis, wooden hull shaped like a small pirate ship bow with carved shark figurehead, tiny mast with tattered sail, cannon on the side, open cockpit with wooden seat and ship wheel steering',
    'warm brown painted wood planks, brass trims, off-white tattered sail cloth, dark iron cannon'),
  kart('kart_vex', 2,
    'alien flying saucer style go-kart chassis, round lime green spaceship body with glass bubble dome behind the seat, small fins, glowing purple vents, open cockpit with seat and steering wheel',
    'lime green metallic paint, purple glowing vents, silver rivets, light blue glass dome'),
  kart('kart_blaze', 2,
    'rugged off-road racing buggy go-kart chassis, orange tubular frame, skid plates, roof light bar, spare parts, open cockpit with racing seat and steering wheel',
    'bright orange painted tubes with white racing stripes, dusty grey skid plates, black seat'),
  kart('kart_doom_kid', 2,
    'menacing cartoon demon go-kart chassis, glossy black body with red spikes and small horns at the front, two dragon head shaped exhaust pipes at the back, open cockpit with seat and steering wheel',
    'glossy black paint with crimson red accents, dark metal dragon exhausts with glowing orange mouths'),
  {
    id: 'wheel_standard', category: 'karts', kind: 'wheel', priority: 1,
    prompt: `single chunky go-kart wheel, wide black rubber tire with deep tread blocks, shiny five spoke rim, seen as a single isolated wheel, ${STYLE}`,
    texturePrompt: `black rubber tire with grey tread, polished silver rim, ${TEX_STYLE}`,
    polycount: 2000, fit: { axis: 'max', size: 0.62 }, collider: 'none', textureSize: 512,
  },
  {
    id: 'wheel_monster', category: 'karts', kind: 'wheel', priority: 2,
    prompt: `single oversized monster truck style kart wheel, very wide knobby black off-road tire, yellow steel rim with bolts, single isolated wheel, ${STYLE}`,
    texturePrompt: `black knobby rubber tire, yellow painted steel rim with silver bolts, ${TEX_STYLE}`,
    polycount: 2000, fit: { axis: 'max', size: 0.8 }, collider: 'none', textureSize: 512,
  },

  // ───────────────────────── Characters (A-pose, rigged by Meshy) ─────────────────────────
  character('char_nitro_jack', 1,
    'mischievous young adult human racer, oversized head, cocky grin, spiky brown hair, aviator goggles on forehead, red racing jacket, black gloves, chunky boots',
    'tan skin, spiky brown hair, red racing jacket with white stripes, black gloves, brown boots, brass goggles'),
  character('char_luna_volt', 1,
    'young female inventor racer, oversized head, big confident smile, long purple hair in a high ponytail, futuristic visor, blue tech jumpsuit with glowing panels, tool belt, chunky boots',
    'light skin, vivid purple hair, electric blue jumpsuit with cyan glowing lines, silver tool belt, white boots'),
  character('char_rocco', 2,
    'huge muscular cartoon gorilla racer standing upright, oversized head, goofy competitive grin, tiny racing helmet, yellow tank top, big hands, short legs',
    'dark grey fur, lighter grey face and chest, yellow tank top, red tiny helmet'),
  character('char_gizmo', 2,
    'small cute bipedal robot racer, oversized boxy head with a digital screen face showing sarcastic eyes, short stubby arms and legs, antenna',
    'white and teal plastic shell, black screen face with green digital eyes, orange joints'),
  character('char_captain_fang', 2,
    'cartoon shark pirate captain racer standing upright on two legs, oversized head, huge toothy grin, giant exaggerated tricorn pirate hat, long captain coat, belt with buckle, boots',
    'blue-grey shark skin with white belly, white teeth, dark navy coat with gold trims, black hat with gold trim'),
  character('char_vex', 2,
    'cartoon green alien racer with three big eyes, oversized round head, small antennae, slim body, silver space suit, gloves, boots',
    'lime green skin, three large black and white eyes, silver space suit with purple accents'),
  character('char_blaze', 2,
    'adventurous cartoon fox racer standing upright, oversized head, big fluffy tail, cheeky smile, open-face racing helmet, orange bomber jacket, scarf, boots',
    'orange and white fur, orange leather bomber jacket, white scarf, brown boots, white helmet'),
  character('char_doom_kid', 2,
    'small cute chaotic cartoon demon kid racer, oversized head, little horns, mischievous fanged grin, tiny bat wings, pointy tail, black hoodie, sneakers',
    'crimson red skin, black horns, black hoodie with red trims, red and black sneakers'),

  // ─────── Owner's roster (recreated from the names of the owner's earlier Meshy assets) ───────
  // The originals were image-to-3D tasks whose downloads had expired; only their names were
  // recoverable, so these are new text-to-3D interpretations, not copies of those models.
  kart('kart_purple_skull', 3,
    'punk rock go-kart chassis, angular purple body with a big cartoon skull emblem on the nose, metal studs, chain details, twin chrome exhaust pipes, open cockpit with bucket seat and small steering wheel',
    'deep purple glossy paint, bone white cartoon skull emblem, black studded trims, chrome exhausts, black seat'),
  kart('kart_blue_turbo', 3,
    'sporty turbo go-kart chassis, smooth rounded bright blue body, large turbocharger and intake scoop at the back, small rear wing, racing number plate without numbers, open cockpit with bucket seat and small steering wheel',
    'bright blue glossy paint with white racing stripes, silver turbo, teal accents, dark grey seat'),
  kart('kart_red_flame', 3,
    'aggressive flame go-kart chassis, low red body with sculpted fire shaped side panels, exposed engine at the back with exhaust flames, open cockpit with bucket seat and small steering wheel',
    'glossy red paint with yellow and orange painted flames, black engine parts, chrome pipes, black seat'),
  kart('kart_orange_wrench', 3,
    'mechanic workshop go-kart chassis, boxy orange body made of bolted panels, giant wrench mounted on the side, toolbox at the back, exposed gears, open cockpit with bucket seat and small steering wheel',
    'bright orange worn paint, steel grey bolts and wrench, dark gears, brown toolbox, black seat'),
  character('char_skull_punk', 3,
    'cool punk rock teen racer, oversized head, confident smirk, tall purple mohawk, black leather jacket with a cartoon skull on the back, studded wristbands, ripped jeans, chunky boots',
    'pale skin, purple mohawk, black leather jacket with white skull print, silver studs, dark blue jeans, black boots'),
  character('char_orange_hair', 3,
    'energetic young mechanic racer, oversized head, big friendly grin, messy bright orange hair, freckles, orange work overalls with rolled sleeves, tool belt, gloves, chunky work boots',
    'light freckled skin, bright orange hair, orange overalls with grey patches, brown tool belt, yellow gloves, brown boots'),
  character('char_teal_pigtail', 3,
    'cheerful young female racer, oversized head, big bright smile, long teal hair in two pigtails, racing goggles on forehead, blue and white racing suit, fingerless gloves, sneakers',
    'light skin, vivid teal hair, blue and white racing suit, black fingerless gloves, white sneakers, silver goggles'),
  character('char_purple_hair', 3,
    'stylish daredevil racer, oversized head, sly grin, long wavy purple hair, red racing jacket with flame print, black gloves, scarf, chunky boots',
    'tan skin, purple hair, red jacket with yellow and orange flames, black gloves, white scarf, black boots'),

  // ───────────────────────── Items / weapons / pickups ─────────────────────────
  item('item_box', 1, 'mystery power-up crate, rounded glowing cube box with a big question mark shape embossed on each side, metal corner caps',
    'bright magenta and gold panels, glowing yellow question mark shapes, silver corners', 1.4),
  item('item_nitro_capsule', 1, 'small glowing nitro energy capsule, glass cylinder with metal caps, glowing liquid inside',
    'glowing cyan liquid in clear glass, chrome caps with orange bands', 0.9),
  item('item_rocket_punch', 2, 'cartoon rocket powered boxing glove projectile, big red boxing glove with small rocket thrusters at the back',
    'glossy red leather boxing glove, white cuff, silver thrusters', 1.1),
  item('item_slime_trap', 2, 'gooey green slime trap blob puddle with bubbles, low flat cartoon slime splat',
    'translucent toxic green slime with lighter bubbles', 1.6),
  item('item_chaos_bomb', 2, 'round cartoon bomb with lit fuse, spiky metal bands, skull-free',
    'matte black iron bomb, orange striped bands, brown fuse with sparkle tip', 1.0),
  item('item_oil_barrel', 3, 'small dented oil barrel with leaking black oil',
    'dark blue painted barrel with yellow band, shiny black oil', 1.0),
  {
    id: 'trophy_cup', category: 'weapons', kind: 'trophy', priority: 2,
    prompt: `large cartoon racing championship trophy cup, two big curved handles, checkered flag motif, star on top, stepped pedestal, ${STYLE}`,
    texturePrompt: `polished shiny gold metal with black and white checkered band, ${TEX_STYLE}`,
    polycount: 4000, fit: { axis: 'height', size: 1.0 }, collider: 'none', textureSize: 512,
  },

  // ───────────────────────── Generic track props ─────────────────────────
  prop('prop_tire_stack', 1, 'any', 'stack of three old racing tires used as track barrier, red and white painted', 'black rubber tires with red and white painted stripes', 1.0, 'cylinder'),
  prop('prop_traffic_cone', 3, 'any', 'cartoon traffic cone, chunky', 'bright orange cone with white reflective stripes', 0.8, 'cylinder'),

  // ───────────────────────── Tropical Mayhem ─────────────────────────
  prop('env_palm_tree', 1, 'tropical', 'tropical palm tree, exaggerated curved trunk, chunky bright green fronds, coconuts', 'tan ringed palm trunk, bright green leaves, brown coconuts', 9, 'cylinder'),
  prop('env_tropical_bush', 1, 'tropical', 'lush tropical bush with big glossy leaves and pink hibiscus flowers', 'saturated green leaves, pink and yellow flowers', 2.2, 'none'),
  prop('env_beach_rock', 1, 'tropical', 'large smooth beach boulder cluster, rounded rocks', 'warm sandy grey stone with moss patches', 4, 'sphere'),
  prop('env_shipwreck', 1, 'tropical', 'abandoned wrecked wooden pirate ship hull lying on its side, broken mast, holes in planks', 'weathered brown wood, faded red stripe, green algae', 18, 'box'),
  prop('env_tiki_hut', 2, 'tropical', 'tropical tiki beach hut on stilts with straw thatched roof', 'bamboo walls, golden straw roof, painted tiki details', 7, 'box'),
  prop('env_tiki_totem', 2, 'tropical', 'carved wooden tiki totem pole with funny faces', 'painted wood with teal, orange and red details', 4, 'cylinder'),
  prop('env_crab', 1, 'tropical', 'giant cartoon red crab with big claws raised, standing pose', 'glossy red-orange shell, white belly, black eyes on stalks', 2.4, 'sphere'),
  prop('env_crates', 2, 'tropical', 'stack of wooden cargo crates and a barrel', 'light brown wooden planks, rope, iron bands', 2.5, 'box'),

  // ───────────────────────── Neon Overdrive ─────────────────────────
  prop('env_neon_tower', 2, 'neon', 'futuristic skyscraper tower with glowing neon window strips and antenna, simple blocky silhouette', 'dark blue glass and steel, glowing magenta and cyan neon strips', 40, 'box'),
  prop('env_neon_block', 2, 'neon', 'futuristic city apartment building block with balconies and glowing signs without letters', 'dark purple concrete, glowing pink and teal panels', 22, 'box'),
  prop('env_hover_car', 2, 'neon', 'retro futuristic hover taxi car without wheels, rounded body, glowing underside', 'glossy yellow paint with checker stripe, cyan underglow', 3.6, 'box'),
  prop('env_street_lamp', 3, 'neon', 'futuristic street lamp post with glowing ring light', 'dark metal post, glowing cyan ring', 6, 'cylinder'),

  // ───────────────────────── Jurassic Rush ─────────────────────────
  prop('env_dinosaur', 2, 'jurassic', 'friendly cartoon long-neck sauropod dinosaur standing, chunky legs, small head', 'green skin with lighter belly and darker spots', 9, 'box'),
  prop('env_giant_fern', 2, 'jurassic', 'giant prehistoric fern plant with big curling fronds', 'deep green fronds with yellow-green tips', 5, 'none'),
  prop('env_ruin_pillar', 2, 'jurassic', 'ancient broken stone temple pillar with carvings and vines', 'mossy grey stone, green vines', 6, 'cylinder'),
  prop('env_giant_mushroom', 3, 'jurassic', 'giant prehistoric mushroom with spotted cap', 'tan stem, red-orange cap with cream spots', 5, 'cylinder'),

  // ───────────────────────── Volcano Riot ─────────────────────────
  prop('env_volcanic_rock', 2, 'volcano', 'jagged volcanic rock formation with glowing lava cracks', 'dark charcoal basalt with glowing orange lava cracks', 6, 'sphere'),
  prop('env_dead_tree', 2, 'volcano', 'charred twisted dead tree with bare branches', 'black charred bark with ember orange glow in cracks', 6, 'cylinder'),
  prop('env_obsidian_crystal', 3, 'volcano', 'cluster of sharp obsidian crystals', 'glossy black and deep purple glass with red rim light', 3, 'sphere'),
  prop('env_lava_vent', 2, 'volcano', 'small volcanic lava vent cone, crater top', 'dark rock with bright orange lava rim', 3, 'cylinder'),

  // ───────────────────────── Candy Carnage ─────────────────────────
  prop('env_lollipop_tree', 2, 'candy', 'giant swirl lollipop on a striped candy stick, tree sized', 'pink and white swirl candy, white stick with red stripes', 7, 'cylinder'),
  prop('env_ice_cream', 2, 'candy', 'giant ice cream cone with three scoops and cherry on top', 'waffle cone, strawberry pink, mint green and chocolate scoops, red cherry', 6, 'cylinder'),
  prop('env_gumdrop', 2, 'candy', 'giant sugar coated gumdrop candy', 'translucent bright cherry red candy with sugar sparkles', 2.2, 'sphere'),
  prop('env_cookie', 3, 'candy', 'giant chocolate chip cookie standing on its edge', 'golden baked cookie with dark chocolate chips', 4, 'cylinder'),
  prop('env_candy_cane', 3, 'candy', 'giant candy cane', 'red and white striped glossy candy', 6, 'cylinder'),

  // ───────────────────────── Frozen Madness ─────────────────────────
  prop('env_snow_pine', 2, 'frozen', 'snowy pine tree with chunky layered branches covered in snow', 'dark green needles with thick white snow caps, brown trunk', 8, 'cylinder'),
  prop('env_ice_crystal', 2, 'frozen', 'large cluster of icy blue crystals', 'translucent pale blue ice with white frost edges', 4, 'sphere'),
  prop('env_snowball', 2, 'frozen', 'giant rolling snowball with chunks of ice stuck in it', 'white packed snow with light blue shading', 2.4, 'sphere'),
  prop('env_igloo', 3, 'frozen', 'cartoon igloo made of ice blocks', 'white and pale blue ice bricks', 5, 'box'),
];

function kart(id, priority, desc, tex) {
  return {
    id, category: 'karts', kind: 'kart-body', priority,
    prompt: `original stylized cartoon racing go-kart body only, ${desc}, compact proportions, front of the kart clearly distinguishable, NO WHEELS, empty wheel hubs, no tires, no driver, no character, ${STYLE}`,
    texturePrompt: `${tex}, ${TEX_STYLE}`,
    polycount: 8000, fit: { axis: 'length', size: 2.3 }, collider: 'box', textureSize: 1024,
  };
}

function character(id, priority, desc, tex) {
  return {
    id, category: 'characters', kind: 'character', priority,
    prompt: `original stylized cartoon arcade racing character, ${desc}, full body, standing in neutral A-pose with arms away from the body, ${STYLE}, suitable for humanoid rigging`,
    texturePrompt: `${tex}, ${TEX_STYLE}`,
    polycount: 9000, pose: 'a-pose', rig: true, fit: { axis: 'height', size: 1.35 }, collider: 'none', textureSize: 1024,
  };
}

function item(id, priority, desc, tex, size) {
  return {
    id, category: 'weapons', kind: 'item', priority,
    prompt: `${desc}, ${STYLE}`,
    texturePrompt: `${tex}, ${TEX_STYLE}`,
    polycount: 2500, fit: { axis: 'max', size }, collider: 'sphere', textureSize: 512,
  };
}

function prop(id, priority, theme, desc, tex, size, collider) {
  return {
    id, category: 'environment', kind: 'prop', priority, theme,
    prompt: `${desc}, ${STYLE}`,
    texturePrompt: `${tex}, ${TEX_STYLE}`,
    polycount: id === 'env_neon_tower' || id === 'env_shipwreck' ? 6000 : 3500,
    fit: { axis: 'max', size }, collider, textureSize: 512,
  };
}
