# D&D 5e Full-Screen CRPG Game UI & Roll Cards localization (zh-CN)
dnd-stage-renderer-badge = D&D 5e 游戏界面
dnd-hud-open-sheet = 角色卡
dnd-hud-open-sheet-aria =
    .aria-label = 打开冒险者角色卡与行囊窗口
    .title = 打开角色卡与行囊
dnd-hud-open-backlog = 剧情回溯
dnd-hud-open-backlog-aria =
    .aria-label = 打开完整编年史回溯与分支记录
    .title = 打开剧情回溯与分支
dnd-stage-zone-label = 区域
dnd-stage-quest-label = 章节
dnd-stage-stance-combat = 遭遇战 · 第 { $round } 轮
dnd-stage-stance-explore = 探索中
dnd-stage-clear-highlights = 清除高亮
dnd-stage-stream-error = 会话流同步异常：{ $message }
dnd-stage-queued-toast = 就绪微操：{ $summary }

# D&D 5e Roll Result Cards (registered via ctx.tavernStoryUI.registerMechanicCard)
dnd-card-ability-title = D&D 属性检定
dnd-card-attack-title = D&D 攻击检定
dnd-card-total = 总计 { $total }
dnd-card-dc = 难度 DC { $dc }
dnd-card-outcome-success = 检定成功
dnd-card-outcome-failure = 检定失败
dnd-card-ability-skill = { $ability } · { $skill }
dnd-card-mode-advantage = 优势
dnd-card-mode-disadvantage = 劣势
dnd-card-ability-outcome-critical-success = 大成功 (Nat 20)
dnd-card-ability-outcome-critical-failure = 大失败 (Nat 1)
dnd-card-ability-breakdown = d20({ $keptD20 }) { $modifier } = { $total }
dnd-card-ability-breakdown-multi = 2d20[{ $rolls }] → { $keptD20 } { $modifier } = { $total }
dnd-card-attack-actor = { $attacker } · { $weapon }
dnd-card-attack-actor-vs-target = { $attacker } · { $weapon } → { $target }
dnd-card-attack-to-hit = 命中 { $toHit } vs AC { $ac }
dnd-card-hit-critical = 重击! (Nat 20)
dnd-card-hit = 命中
dnd-card-miss = 未命中
dnd-card-critical-miss = 失手 (Nat 1)
dnd-card-damage-typed = 造成 { $damage } 点{ $damageType }伤害
dnd-card-damage-plain = 造成 { $damage } 点伤害
dnd-card-attack-breakdown-hit = d20[{ $rolls }] { $bonus } · 伤害 { $formula } [{ $damageRolls }]
dnd-card-attack-breakdown-miss = d20[{ $rolls }] { $bonus }

# Latest D20 Roll Trophy Banner & In-Scene Dice Plaques
dnd-roll-d20-chip = d20 = { $d20 }
dnd-roll-attack-summary = { $weapon } · 命中 { $toHit } vs AC { $ac }
dnd-roll-attack-damage = { $damage } 伤害
dnd-roll-ability-summary = { $label } · 检定 { $total }
dnd-roll-ability-dc = vs DC { $dc }
dnd-roll-secret-unlocked = 破译秘闻：{ $secret }
dnd-roll-running = 骰点裁决中…
dnd-roll-outcome-crit-hit = 重击!
dnd-roll-outcome-hit = 命中
dnd-roll-outcome-crit-miss = 大失手
dnd-roll-outcome-miss = 未命中
dnd-roll-outcome-crit-success = 大成功!
dnd-roll-outcome-success = 成功
dnd-roll-outcome-crit-fail = 大失败
dnd-roll-outcome-fail = 失败

# Floating Enemy Encounter Stage
dnd-enemy-locked-badge = 锁定
dnd-enemy-ac-badge = AC { $ac }
dnd-enemy-hp-text = { $hp } / { $maxHp }
dnd-enemy-strike-btn = 斩击
dnd-enemy-strike-aria =
    .aria-label = 锁定并攻击 { $name }
    .title = 立即向 { $name } 发起攻击

# Center-Screen RPG Narrative Box
dnd-scene-prologue = 序幕 · 开场
dnd-scene-chapter = 第 { $turn } 幕
dnd-scene-counter = { $current } / { $total }
dnd-scene-prev-aria =
    .aria-label = 查看上一幕剧情
    .title = 上一幕
dnd-scene-next-aria =
    .aria-label = 查看下一幕剧情
    .title = 下一幕
dnd-scene-latest-btn = 回到当前幕
dnd-scene-reroll-aria =
    .aria-label = 重新推演本幕剧情
    .title = 重掷本幕分支
dnd-scene-player-action-label = { $name } 的行动
dnd-scene-dm-streaming = 地下城主正在推演命运与骰点…
dnd-scene-cancel-btn = 中止推演
dnd-scene-empty-title = 踏入地下城深渊
dnd-scene-empty-desc = 从下方技能栏点选战术行动，或唤出自由行动框书写你的开场宣言。
dnd-scene-empty-input-btn = 输入开场行动
dnd-scene-narrator-badge = 地下城主

# Hero Character Sheet Modal & Bottom Hero Orb Plaque
dnd-sheet-modal-title = 冒险者档案与随身行囊
dnd-sheet-modal-desc = 查看角色生命、护甲、六维属性检定、药水装备与同行伙伴羁绊。
dnd-backlog-modal-title = 冒险编年史回溯与时间线分支
dnd-backlog-modal-desc = 查阅完整跑团回合记录、编辑历史行动或切换平行剧情分支。
dnd-hero-vital-healthy = 状态良好
dnd-hero-vital-bloodied = 重伤濒危
dnd-hero-vital-downed = 昏迷倒地
dnd-hero-hp-label = 生命 HP
dnd-hero-stat-ac = 护甲 AC
dnd-hero-stat-prof = 熟练
dnd-hero-stat-gold = 金币 GP
dnd-hero-ac-short = AC { $ac }
dnd-hero-gp-short = { $gold } GP
dnd-hero-slots-short = 法术位
dnd-hero-spell-slots-label = 一环法术位
dnd-hero-spell-slots-depleted = 耗尽
dnd-hero-conditions-label = 状态效果
dnd-hero-abilities-label = 六维属性（点击直接发起属性检定）
dnd-ability-str = 力量 STR
dnd-ability-dex = 敏捷 DEX
dnd-ability-con = 体质 CON
dnd-ability-int = 智力 INT
dnd-ability-wis = 感知 WIS
dnd-ability-cha = 魅力 CHA
dnd-ability-check-aria =
    .aria-label = 发起 { $ability } 属性检定
    .title = 点击发起 { $ability } 检定

# Hero Sheet Drawers (Inventory & Party)
dnd-tab-inventory = 装备与补给
dnd-tab-party = 同伴与线索
dnd-potion-card-title = 治疗药水
dnd-potion-count-badge = ×{ $count }
dnd-potion-drink-btn = 饮用 (+{ $heal } HP)
dnd-potion-full-hp = 生命已满
dnd-potion-empty = 已耗尽
dnd-potion-local-summary = 快捷饮用一瓶治疗药水，恢复 { $heal } 点生命值
dnd-inventory-heading = 随身装备与道具
dnd-inventory-empty = 行囊中暂无登记物品
dnd-companion-heading = 同行伙伴
dnd-companion-avatar-alt = { $name } 的头像
dnd-companion-trust-label = 羁绊信任
dnd-companion-trust-short = 信任 { $trust }
dnd-companion-oath-unlocked = 银月誓言
dnd-companion-oath-locked = 25 点解锁誓言
dnd-clues-heading = 已掌握线索与真言
dnd-clues-empty = 通过察觉或奥秘检定探索遗迹秘闻
dnd-a2ui-hud-heading = 地下城主动态卷轴

# Bottom RPG Skill Bar Dock
dnd-dock-cat-combat = 战斗技能
dnd-dock-cat-skills = 探索检定
dnd-dock-cat-utility = 队伍补给
dnd-dock-target-enemy = 目标：{ $target }
dnd-dock-target-explore = 自由态势
dnd-skill-cost-slot1 = 1环
dnd-skill-cost-cantrip = 戏法
dnd-skill-cost-instant = 瞬发
dnd-skill-weapon-tile = 武器斩击
dnd-skill-smite-tile = 至圣斩
dnd-skill-lay-hands-tile = 圣疗术
dnd-skill-fire-bolt-tile = 火焰箭
dnd-skill-missile-tile = 魔法飞弹
dnd-skill-burning-tile = 燃烧之手
dnd-skill-dodge-tile = 掩体闪避
dnd-skill-perception-tile = 察觉
dnd-skill-arcana-tile = 奥秘
dnd-skill-stealth-tile = 潜行
dnd-skill-investigation-tile = 调查
dnd-skill-persuasion-tile = 游说
dnd-skill-potion-tile = 治疗药水
dnd-skill-companion-tile = 询问同伴
dnd-skill-rest-tile = 原地短休
dnd-skill-custom-tile = 自由行动
dnd-skill-custom-sub = 输入台词
dnd-skill-custom-aria =
    .aria-label = 弹出自定义行动与对话输入框
    .title = 自由输入自定义行动或角色台词
dnd-act-weapon-default = 近战武器

# Pop-up Custom Action & Dialogue Input Modal
dnd-input-modal-title = 宣布你的行动或台词
dnd-input-modal-desc = 自由描述你的战术创意、环境互动或对角色说的话（回车立即执行并收起窗口）。
dnd-input-modal-placeholder =
    .placeholder = 例如：借着火把微光检查祭坛第三块星纹石砖，或掩护塞拉芬娜向断柱后撤…
    .aria-label = 输入你的自定义跑团行动或台词
dnd-input-visibility-label =
    .aria-label = 选择发言可见范围
dnd-input-visibility-public = 公开行动 / 发言
dnd-input-visibility-whisper = 私语 → { $name }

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
