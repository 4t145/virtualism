# D&D 5e Tactical CRPG Stage Renderer localization (en-US)
dnd-stage-renderer-badge = D&D 5e RPG UI
dnd-stage-toggle-sheet =
    .aria-label = Toggle adventurer character sheet pane
    .title = Character Sheet
dnd-stage-sheet-btn = Sheet
dnd-stage-zone-label = Zone
dnd-stage-quest-label = Quest
dnd-stage-stance-combat = Combat · Round { $round }
dnd-stage-stance-explore = Exploration
dnd-stage-clear-highlights = Clear Highlights
dnd-stage-stream-error = Session stream error: { $message }
dnd-stage-queued-heading = Queued Quick Actions (woven into next turn):

# Latest D20 Roll Trophy Banner
dnd-roll-d20-chip = d20 = { $d20 }
dnd-roll-attack-summary = { $weapon } · To Hit { $toHit } vs AC { $ac }
dnd-roll-attack-damage = { $damage } dmg
dnd-roll-ability-summary = { $label } · Total { $total }
dnd-roll-ability-dc = vs DC { $dc }
dnd-roll-outcome-crit-hit = Crit!
dnd-roll-outcome-hit = Hit
dnd-roll-outcome-crit-miss = Nat 1
dnd-roll-outcome-miss = Miss
dnd-roll-outcome-crit-success = Nat 20!
dnd-roll-outcome-success = Success
dnd-roll-outcome-crit-fail = Nat 1
dnd-roll-outcome-fail = Failure

# Enemy Target Lock Deck
dnd-enemy-deck-label = Hostile Targets (click to lock target)
dnd-enemy-locked-badge = Locked
dnd-enemy-ac-badge = AC { $ac }
dnd-enemy-hp-text = { $hp } / { $maxHp } HP
dnd-enemy-strike-btn = Strike
dnd-enemy-strike-aria =
    .aria-label = Lock and attack { $name }
    .title = Attack { $name } immediately

# Hero Character Sheet
dnd-hero-vital-healthy = Healthy
dnd-hero-vital-bloodied = Bloodied
dnd-hero-vital-downed = Downed · Death Save
dnd-hero-hp-label = Hit Points
dnd-hero-stat-ac = Armor AC
dnd-hero-stat-prof = Prof Bonus
dnd-hero-stat-gold = Gold GP
dnd-hero-spell-slots-label = Lv.1 Spell Slots
dnd-hero-spell-slots-depleted = Depleted
dnd-hero-conditions-label = Active Conditions
dnd-hero-abilities-label = Ability Scores (click to roll check)
dnd-ability-str = STR
dnd-ability-dex = DEX
dnd-ability-con = CON
dnd-ability-int = INT
dnd-ability-wis = WIS
dnd-ability-cha = CHA
dnd-ability-check-aria =
    .aria-label = Roll a { $ability } ability check
    .title = Roll a { $ability } check in the current scene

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
dnd-companion-oath-unlocked = Elven Oath Unlocked
dnd-companion-oath-locked = Unlocks story oath at 25
dnd-clues-heading = Clues & True Words
dnd-clues-empty = Roll Perception or Arcana checks to uncover dungeon secrets
dnd-a2ui-hud-heading = DM Interactive Panel

# BG3-Style Tactical Action Hotbar
dnd-hotbar-title = Tactical Hotbar
dnd-hotbar-target-enemy = Target: { $target }
dnd-hotbar-target-none = Stance: Free Exploration
dnd-hotbar-cat-combat = Combat & Class
dnd-hotbar-cat-skills = Skill Checks
dnd-hotbar-cat-utility = Items & Rest
dnd-hotbar-toggle =
    .aria-label = Toggle tactical action hotbar
    .title = Toggle Tactical Hotbar

# Hotbar Buttons & Dispatched Turn Prompts
dnd-act-weapon-strike = Strike ({ $weapon })
dnd-act-weapon-default = Weapon
dnd-act-smite = Divine Smite (1 Slot)
dnd-act-lay-on-hands = Lay on Hands
dnd-act-fire-bolt = Fire Bolt (Cantrip)
dnd-act-magic-missile = Magic Missile (1 Slot)
dnd-act-burning-hands = Burning Hands (1 Slot)
dnd-act-dodge = Dodge & Take Cover
dnd-act-skill-perception = Perception (WIS)
dnd-act-skill-arcana = Arcana (INT)
dnd-act-skill-stealth = Stealth (DEX)
dnd-act-skill-investigation = Investigation (INT)
dnd-act-skill-persuasion = Persuasion (CHA)
dnd-act-drink-potion = Quaff Potion (+{ $heal } HP · ×{ $count })
dnd-act-ask-companion = Ask Companion Advice
dnd-act-short-rest = Short Rest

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
