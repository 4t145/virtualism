# D&D 5e Tactical CRPG Stage Renderer localization (zh-CN)
dnd-stage-renderer-badge = D&D 5e 跑团界面
dnd-stage-toggle-sheet =
    .aria-label = 展开或收起冒险者角色卡面板
    .title = 角色卡面板
dnd-stage-sheet-btn = 角色卡
dnd-stage-zone-label = 区域
dnd-stage-quest-label = 章节
dnd-stage-stance-combat = 战斗交锋 · 第 { $round } 轮
dnd-stage-stance-explore = 地下城探索中
dnd-stage-clear-highlights = 清除变动高亮
dnd-stage-stream-error = 会话流同步异常：{ $message }
dnd-stage-queued-heading = 已就绪的战术微操（将在下一回合一并结算）：

# Latest D20 Roll Trophy Banner
dnd-roll-d20-chip = d20 = { $d20 }
dnd-roll-attack-summary = { $weapon } · 命中 { $toHit } vs AC { $ac }
dnd-roll-attack-damage = { $damage } 点伤害
dnd-roll-ability-summary = { $label } · 总计 { $total }
dnd-roll-ability-dc = vs DC { $dc }
dnd-roll-outcome-crit-hit = 重击!
dnd-roll-outcome-hit = 命中
dnd-roll-outcome-crit-miss = 大失手
dnd-roll-outcome-miss = 未命中
dnd-roll-outcome-crit-success = 大成功!
dnd-roll-outcome-success = 成功
dnd-roll-outcome-crit-fail = 大失败
dnd-roll-outcome-fail = 失败

# Enemy Target Lock Deck
dnd-enemy-deck-label = 遭遇敌方目标（点击锁定攻击目标）
dnd-enemy-locked-badge = 已锁定
dnd-enemy-ac-badge = AC { $ac }
dnd-enemy-hp-text = { $hp } / { $maxHp } HP
dnd-enemy-strike-btn = 攻击
dnd-enemy-strike-aria =
    .aria-label = 锁定并攻击 { $name }
    .title = 立即向 { $name } 发起攻击

# Hero Character Sheet
dnd-hero-vital-healthy = 状态良好
dnd-hero-vital-bloodied = 重伤濒危
dnd-hero-vital-downed = 昏迷倒地 · 需死亡豁免
dnd-hero-hp-label = 生命值 HP
dnd-hero-stat-ac = 护甲 AC
dnd-hero-stat-prof = 熟练加值
dnd-hero-stat-gold = 金币 GP
dnd-hero-spell-slots-label = 一环法术位
dnd-hero-spell-slots-depleted = 魔力耗尽
dnd-hero-conditions-label = 当前状态效果
dnd-hero-abilities-label = 六维属性（点击发起检定）
dnd-ability-str = 力量 STR
dnd-ability-dex = 敏捷 DEX
dnd-ability-con = 体质 CON
dnd-ability-int = 智力 INT
dnd-ability-wis = 感知 WIS
dnd-ability-cha = 魅力 CHA
dnd-ability-check-aria =
    .aria-label = 发起 { $ability } 属性检定
    .title = 点击在当前场景发起 { $ability } 检定

# Hero Sheet Drawers (Inventory & Party)
dnd-tab-inventory = 行囊补给
dnd-tab-party = 同伴线索
dnd-potion-card-title = 治疗药水
dnd-potion-count-badge = ×{ $count }
dnd-potion-drink-btn = 饮用 (+{ $heal } HP)
dnd-potion-full-hp = 生命已满
dnd-potion-empty = 已耗尽
dnd-potion-local-summary = 快捷饮用一瓶治疗药水，恢复 { $heal } 点生命值
dnd-inventory-heading = 随身装备与道具
dnd-inventory-empty = 行囊中暂无登记物品
dnd-companion-heading = 同行队伍
dnd-companion-avatar-alt = { $name } 的头像
dnd-companion-trust-label = 同伴信任度
dnd-companion-oath-unlocked = 银月誓言已解锁
dnd-companion-oath-locked = 25 点解锁专属支线
dnd-clues-heading = 已掌握线索与真言
dnd-clues-empty = 探索遗迹、执行察觉或奥秘检定以收集秘闻线索
dnd-a2ui-hud-heading = 地下城主动态面板

# BG3-Style Tactical Action Hotbar
dnd-hotbar-title = 战术行动栏
dnd-hotbar-target-enemy = 锁定目标：{ $target }
dnd-hotbar-target-none = 当前态势：自由探索
dnd-hotbar-cat-combat = 战斗与职业
dnd-hotbar-cat-skills = 技能检定
dnd-hotbar-cat-utility = 补给与休整
dnd-hotbar-toggle =
    .aria-label = 展开或收起战术行动快捷栏
    .title = 展开或收起战术行动栏

# Hotbar Buttons & Dispatched Turn Prompts
dnd-act-weapon-strike = 武器攻击（{ $weapon }）
dnd-act-weapon-default = 近战武器
dnd-act-smite = 至圣斩爆发（耗1环）
dnd-act-lay-on-hands = 圣疗术援助
dnd-act-fire-bolt = 火焰箭（戏法）
dnd-act-magic-missile = 魔法飞弹（耗1环）
dnd-act-burning-hands = 燃烧之手（耗1环）
dnd-act-dodge = 谨慎闪避与掩体机动
dnd-act-skill-perception = 察觉侦察 (WIS)
dnd-act-skill-arcana = 奥秘破译 (INT)
dnd-act-skill-stealth = 潜行推进 (DEX)
dnd-act-skill-investigation = 调查机关 (INT)
dnd-act-skill-persuasion = 游说交涉 (CHA)
dnd-act-drink-potion = 瞬发饮药 (+{ $heal } HP · ×{ $count })
dnd-act-ask-companion = 请同伴侦察掩护
dnd-act-short-rest = 原地短休整顿

# Prompt Templates Sent to DM
dnd-prompt-weapon-target = 我手持{ $weapon }向「{ $target }」发起攻击，请执行攻击与伤害检定！
dnd-prompt-weapon-general = 我握紧{ $weapon }上前发起攻击，请裁决命中与伤害检定！
dnd-prompt-smite-target = 我高举{ $weapon }向「{ $target }」倾注光耀神力发动【至圣斩（消耗 1 个一环法术位）】，请执行攻击与至圣斩额外光耀伤害检定！
dnd-prompt-smite-general = 我倾注光耀神力发动【至圣斩（消耗 1 个一环法术位）】挥剑斩击眼前的强敌！
dnd-prompt-lay-on-hands = 我调动圣武士的【圣疗术（Lay on Hands）】按住伤口注入温暖圣光恢复生命值。
dnd-prompt-fire-bolt-target = 我凝聚星火向「{ $target }」射出戏法【火焰箭（Fire Bolt）】，请执行远程法术攻击检定！
dnd-prompt-fire-bolt-general = 我凝聚奥术火花射出一道戏法【火焰箭（Fire Bolt）】试探前方目标！
dnd-prompt-magic-missile-target = 我消耗 1 个一环法术位施放【魔法飞弹（Magic Missile）】，三枚必中力场光矢齐射轰向「{ $target }」！
dnd-prompt-magic-missile-general = 我消耗 1 个一环法术位施放【魔法飞弹（Magic Missile）】，射出三枚必中力场光矢打击敌人！
dnd-prompt-burning-hands = 我消耗 1 个一环法术位双手合拢喷涌出 15 尺锥形烈焰施放【燃烧之手（Burning Hands，DC 13 敏捷豁免）】！
dnd-prompt-dodge = 我压低重心依托附近石柱掩体采取【闪避（Dodge）】防御姿态，观察敌方破绽。
dnd-prompt-skill-perception = 我屏住呼吸环顾四周阴影、地面石砖与高处动静，请求进行【察觉（Perception, WIS）】检定。
dnd-prompt-skill-arcana = 我走近审视周围的星象铭文与奥术灵光流动，请求进行【奥秘（Arcana, INT）】检定。
dnd-prompt-skill-stealth = 我借着裂谷暗影与掩体放轻脚步悄声潜行推进，请求进行【潜行（Stealth, DEX）】检定。
dnd-prompt-skill-investigation = 我仔细检查眼前的机关缝隙、石碑刻痕与可疑器物，请求进行【调查（Investigation, INT）】检定。
dnd-prompt-skill-persuasion = 我尝试以坦诚而坚定的言辞进行交涉说服，请求进行【游说（Persuasion, CHA）】检定。
dnd-prompt-ability-check = 我尝试运用【{ $ability }】应对眼前的处境，请地下城主裁决相应的属性检定。
dnd-prompt-ask-companion = 我向身旁的同伴低声询问她对眼前地形、敌人动向与机关风险的侦察判断。
dnd-prompt-short-rest = 确认周边暂时安全后，我们在掩体旁进行一次【短休（Short Rest）】，包扎伤势、调息恢复体力与魔力。
