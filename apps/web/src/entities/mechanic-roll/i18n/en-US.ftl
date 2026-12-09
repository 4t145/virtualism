# Mechanic roll entity localization (en-US)
mechanic-card-dice-title = Dice Check
mechanic-card-dnd-ability-title = D&D Ability Check
mechanic-card-dnd-attack-title = D&D Attack Roll
mechanic-card-secret-title = Secret Verification
mechanic-card-memory-title = Memory Recall
mechanic-card-commit-title = World State Sync
mechanic-card-a2ui-title = Generative UI Render
mechanic-card-state-and-a2ui-title = State & UI Sync
mechanic-card-generic-title = Mechanic: { $mechanicId }

mechanic-dice-total = Total { $total }
mechanic-dice-dc = DC { $dc }
mechanic-dice-rolls = Rolls: { $rolls }
mechanic-dice-outcome-critical-success = Critical Success
mechanic-dice-outcome-success = Success
mechanic-dice-outcome-failure = Failure
mechanic-dice-outcome-critical-failure = Critical Failure

mechanic-dnd-ability-str = STR
mechanic-dnd-ability-dex = DEX
mechanic-dnd-ability-con = CON
mechanic-dnd-ability-int = INT
mechanic-dnd-ability-wis = WIS
mechanic-dnd-ability-cha = CHA
mechanic-dnd-ability-skill = { $ability } · { $skill }
mechanic-dnd-mode-advantage = Advantage
mechanic-dnd-mode-disadvantage = Disadvantage
mechanic-dnd-ability-outcome-critical-success = Critical Success (Nat 20)
mechanic-dnd-ability-outcome-critical-failure = Critical Failure (Nat 1)
mechanic-dnd-ability-breakdown = d20({ $keptD20 }) { $modifier } = { $total }
mechanic-dnd-ability-breakdown-multi = 2d20[{ $rolls }] → { $keptD20 } { $modifier } = { $total }

mechanic-dnd-attack-actor = { $attacker } · { $weapon }
mechanic-dnd-attack-actor-vs-target = { $attacker } · { $weapon } → { $target }
mechanic-dnd-attack-to-hit = To Hit { $toHit } vs AC { $ac }
mechanic-dnd-hit-critical = Critical Hit! (Nat 20)
mechanic-dnd-hit = Hit
mechanic-dnd-miss = Miss
mechanic-dnd-critical-miss = Critical Miss (Nat 1)
mechanic-dnd-damage-typed = Deals { $damage } { $damageType } damage
mechanic-dnd-damage-plain = Deals { $damage } damage
mechanic-dnd-attack-breakdown-hit = d20[{ $rolls }] { $bonus } · Damage { $formula } [{ $damageRolls }]
mechanic-dnd-attack-breakdown-miss = d20[{ $rolls }] { $bonus }

mechanic-secret-unlocked = Clue unlocked: { $path }
mechanic-secret-locked = Locked: { $path }
mechanic-memory-matches =
    { $count ->
        [one] Recalled 1 memory entry
       *[other] Recalled { $count } memory entries
    }
mechanic-commit-applied = World state updated
mechanic-a2ui-rendered = Interactive UI rendered
mechanic-a2ui-rendered-surfaces = Rendered UI surface: { $surfaces }
mechanic-state-and-a2ui-applied = Updated world state and UI surface
mechanic-commit-notes = Reconciled notes: { $notes }
