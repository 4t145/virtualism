# D&D 5e Full-Screen CRPG Game UI & Roll Cards localization (en-US)
dnd-stage-renderer-badge = D&D 5e Game UI
dnd-hud-open-sheet = Character
dnd-hud-open-sheet-aria =
    .aria-label = Open adventurer character sheet and inventory modal
    .title = Character Sheet & Inventory
dnd-hud-open-backlog = Chronicle
dnd-hud-open-backlog-aria =
    .aria-label = Open full chronicle backlog and branch timeline
    .title = Chronicle Backlog & Branches
dnd-stage-zone-label = Zone
dnd-stage-quest-label = Quest
dnd-stage-stance-combat = Combat · Round { $round }
dnd-stage-stance-explore = Exploring
dnd-stage-clear-highlights = Clear Highlights
dnd-stage-stream-error = Session stream error: { $message }
dnd-stage-queued-toast = Queued: { $summary }

# D&D 5e Roll Result Cards (registered via ctx.tavernStoryUI.registerMechanicCard)
dnd-card-ability-title = D&D Ability Check
dnd-card-attack-title = D&D Attack Roll
dnd-card-total = Total { $total }
dnd-card-dc = DC { $dc }
dnd-card-outcome-success = Success
dnd-card-outcome-failure = Failure
dnd-card-ability-skill = { $ability } · { $skill }
dnd-card-mode-advantage = Advantage
dnd-card-mode-disadvantage = Disadvantage
dnd-card-ability-outcome-critical-success = Critical Success (Nat 20)
dnd-card-ability-outcome-critical-failure = Critical Failure (Nat 1)
dnd-card-ability-breakdown = d20({ $keptD20 }) { $modifier } = { $total }
dnd-card-ability-breakdown-multi = 2d20[{ $rolls }] → { $keptD20 } { $modifier } = { $total }
dnd-card-attack-actor = { $attacker } · { $weapon }
dnd-card-attack-actor-vs-target = { $attacker } · { $weapon } → { $target }
dnd-card-attack-to-hit = To Hit { $toHit } vs AC { $ac }
dnd-card-hit-critical = Critical Hit! (Nat 20)
dnd-card-hit = Hit
dnd-card-miss = Miss
dnd-card-critical-miss = Critical Miss (Nat 1)
dnd-card-damage-typed = Deals { $damage } { $damageType } damage
dnd-card-damage-plain = Deals { $damage } damage
dnd-card-attack-breakdown-hit = d20[{ $rolls }] { $bonus } · Damage { $formula } [{ $damageRolls }]
dnd-card-attack-breakdown-miss = d20[{ $rolls }] { $bonus }

# Latest D20 Roll Trophy Banner & In-Scene Dice Plaques
dnd-roll-d20-chip = d20 = { $d20 }
dnd-roll-attack-summary = { $weapon } · To Hit { $toHit } vs AC { $ac }
dnd-roll-attack-damage = { $damage } dmg
dnd-roll-ability-summary = { $label } · Total { $total }
dnd-roll-ability-dc = vs DC { $dc }
dnd-roll-secret-unlocked = Secret Unlocked: { $secret }
dnd-roll-running = Rolling dice…
dnd-roll-outcome-crit-hit = Crit!
dnd-roll-outcome-hit = Hit
dnd-roll-outcome-crit-miss = Nat 1
dnd-roll-outcome-miss = Miss
dnd-roll-outcome-crit-success = Nat 20!
dnd-roll-outcome-success = Success
dnd-roll-outcome-crit-fail = Nat 1
dnd-roll-outcome-fail = Failure

# Floating Enemy Encounter Stage
dnd-enemy-locked-badge = Locked
dnd-enemy-ac-badge = AC { $ac }
dnd-enemy-hp-text = { $hp } / { $maxHp }
dnd-enemy-strike-btn = Strike
dnd-enemy-strike-aria =
    .aria-label = Lock and attack { $name }
    .title = Attack { $name } immediately

# Center-Screen RPG Narrative Box
dnd-scene-prologue = Prologue
dnd-scene-chapter = Scene { $turn }
dnd-scene-counter = { $current } / { $total }
dnd-scene-prev-aria =
    .aria-label = View previous narrative scene
    .title = Previous Scene
dnd-scene-next-aria =
    .aria-label = View next narrative scene
    .title = Next Scene
dnd-scene-latest-btn = Latest Scene
dnd-scene-reroll-aria =
    .aria-label = Regenerate this scene branch
    .title = Reroll Scene
dnd-scene-player-action-label = { $name }'s Action
dnd-scene-dm-streaming = The Dungeon Master is weaving fate…
dnd-scene-cancel-btn = Stop
dnd-scene-empty-title = Enter the Dungeon Depths
dnd-scene-empty-desc = Trigger a tactical skill from the bottom hotbar or open Free Action to declare your opening move.
dnd-scene-empty-input-btn = Declare Opening Action
dnd-scene-narrator-badge = Dungeon Master

# Hero Character Sheet Modal & Bottom Hero Orb Plaque
dnd-sheet-modal-title = Adventurer Sheet & Pack
dnd-sheet-modal-desc = Inspect vitals, armor, clickable ability checks, gear, and companion bonds.
dnd-backlog-modal-title = Adventure Chronicle & Timeline Branches
dnd-backlog-modal-desc = Review the complete turn history, fork past actions, or switch timeline branches.
dnd-hero-vital-healthy = Healthy
dnd-hero-vital-bloodied = Bloodied
dnd-hero-vital-downed = Downed
dnd-hero-hp-label = Hit Points
dnd-hero-stat-ac = Armor AC
dnd-hero-stat-prof = Prof
dnd-hero-stat-gold = Gold GP
dnd-hero-ac-short = AC { $ac }
dnd-hero-gp-short = { $gold } GP
dnd-hero-slots-short = Slots
dnd-hero-spell-slots-label = Lv.1 Spell Slots
dnd-hero-spell-slots-depleted = Depleted
dnd-hero-conditions-label = Conditions
dnd-hero-abilities-label = Ability Scores (click to roll check)
dnd-ability-str = STR
dnd-ability-dex = DEX
dnd-ability-con = CON
dnd-ability-int = INT
dnd-ability-wis = WIS
dnd-ability-cha = CHA
dnd-ability-check-aria =
    .aria-label = Roll a { $ability } ability check
    .title = Roll a { $ability } check

# Hero Sheet Drawers (Inventory & Party)
dnd-tab-inventory = Gear & Items
dnd-tab-party = Party & Quest
dnd-potion-card-title = Healing Potion
dnd-potion-count-badge = ×{ $count }
dnd-potion-drink-btn = Quaff (+{ $heal } HP)
dnd-potion-full-hp = Full HP
dnd-potion-empty = Empty
dnd-potion-local-summary = Quaffed a healing potion, restoring { $heal } HP
dnd-inventory-heading = Equipped Gear & Pack
dnd-inventory-empty = No items recorded in pack
dnd-companion-heading = Party Companions
dnd-companion-avatar-alt = Avatar of { $name }
dnd-companion-trust-label = Companion Bond
dnd-companion-trust-short = Bond { $trust }
dnd-companion-oath-unlocked = Elven Oath
dnd-companion-oath-locked = Oath at 25
dnd-clues-heading = Clues & True Words
dnd-clues-empty = Roll Perception or Arcana checks to uncover dungeon secrets
dnd-a2ui-hud-heading = DM Interactive Panel

# Bottom RPG Skill Bar Dock
dnd-dock-cat-combat = Combat Skills
dnd-dock-cat-skills = Skill Checks
dnd-dock-cat-utility = Party & Items
dnd-dock-target-enemy = Target: { $target }
dnd-dock-target-explore = Free Stance
dnd-skill-cost-slot1 = Lv.1
dnd-skill-cost-cantrip = Cantrip
dnd-skill-cost-instant = Instant
dnd-skill-weapon-tile = Strike
dnd-skill-smite-tile = Divine Smite
dnd-skill-lay-hands-tile = Lay on Hands
dnd-skill-fire-bolt-tile = Fire Bolt
dnd-skill-missile-tile = Magic Missile
dnd-skill-burning-tile = Burning Hands
dnd-skill-dodge-tile = Dodge
dnd-skill-perception-tile = Perception
dnd-skill-arcana-tile = Arcana
dnd-skill-stealth-tile = Stealth
dnd-skill-investigation-tile = Investigate
dnd-skill-persuasion-tile = Persuade
dnd-skill-potion-tile = Heal Potion
dnd-skill-companion-tile = Ask Ally
dnd-skill-rest-tile = Short Rest
dnd-skill-custom-tile = Free Action
dnd-skill-custom-sub = Type Move
dnd-skill-custom-aria =
    .aria-label = Open custom action and dialogue input modal
    .title = Type custom action or spoken dialogue
dnd-act-weapon-default = Weapon

# Pop-up Custom Action & Dialogue Input Modal
dnd-input-modal-title = Declare Custom Action or Dialogue
dnd-input-modal-desc = Describe any tactical maneuver, environmental interaction, or spoken line (press Enter to dispatch and return to the stage).
dnd-input-modal-placeholder =
    .placeholder = e.g. Examine the third star-carved stone behind the altar, or cover Seraphina's flank…
    .aria-label = Type your custom TRPG action or dialogue
dnd-input-visibility-label =
    .aria-label = Select action visibility
dnd-input-visibility-public = Public Action / Dialogue
dnd-input-visibility-whisper = Whisper → { $name }

# Prompt Templates Sent to DM
dnd-prompt-weapon-target = I attack "{ $target }" with my { $weapon }. Please resolve the attack and damage roll!
dnd-prompt-weapon-general = I strike forward with my { $weapon }. Please resolve the attack and damage roll!
dnd-prompt-smite-target = I channel radiant power into my { $weapon } against "{ $target }" using Divine Smite (expending 1 Lv.1 spell slot)!
dnd-prompt-smite-general = I unleash Divine Smite (expending 1 Lv.1 spell slot) with a radiant weapon strike!
dnd-prompt-lay-on-hands = I channel Lay on Hands, pressing radiant warmth into our wounds to restore hit points.
dnd-prompt-fire-bolt-target = I hurl a Fire Bolt cantrip at "{ $target }". Please resolve the ranged spell attack!
dnd-prompt-fire-bolt-general = I cast the Fire Bolt cantrip toward the threat ahead!
dnd-prompt-magic-missile-target = I expend 1 Lv.1 spell slot to cast Magic Missile, firing three unerring force darts into "{ $target }"!
dnd-prompt-magic-missile-general = I expend 1 Lv.1 spell slot to cast Magic Missile, launching three force darts!
dnd-prompt-burning-hands = I expend 1 Lv.1 spell slot to unleash a 15-foot cone of flame with Burning Hands (DC 13 DEX save)!
dnd-prompt-dodge = I brace behind nearby stone cover and take the Dodge action, watching for openings.
dnd-prompt-skill-perception = I scan the shadows, floor tiles, and high ledges carefully—requesting a Perception (WIS) check.
dnd-prompt-skill-arcana = I examine the astral runes and arcane resonance closely—requesting an Arcana (INT) check.
dnd-prompt-skill-stealth = I move silently through the rift shadows from cover to cover—requesting a Stealth (DEX) check.
dnd-prompt-skill-investigation = I inspect the mechanisms, stonework seams, and artifacts closely—requesting an Investigation (INT) check.
dnd-prompt-skill-persuasion = I speak with measured conviction to negotiate—requesting a Persuasion (CHA) check.
dnd-prompt-ability-check = I draw on my { $ability } to handle the situation ahead—please adjudicate an ability check.
dnd-prompt-ask-companion = I quietly ask my companion for her ranger assessment of the terrain, enemies, and traps ahead.
dnd-prompt-short-rest = Making sure the area is secure, we take a Short Rest behind cover to tend wounds and recover strength.
