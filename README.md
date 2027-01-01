# 🐂 小怪兽肉牛俄罗斯方块

本来是小怪兽（xiaomonster），打错成了小怪兽肉牛（xiaomonsteer）。
那就把方块堆成牛排吧。

**在线玩：https://xiaomonsteer.github.io/tetris/**

## 玩法

- **键盘**：← → 移动，↓ 软降，↑ / X 旋转，Z 逆旋，空格硬降，C 暂存，P 暂停，M 静音，R 重开
- **触摸屏**：滑动移动，点按旋转，下滑软降，快滑硬降，上滑暂存；屏幕下方也有按钮
- **音乐**：29 首公共领域/CC 经典录音 mp3 自托管（巴赫、莫扎特、贝多芬、肖邦、格里格、比才、勃拉姆斯、奥芬巴赫、门德尔松、埃尔加、穆索尔斯基、亨德尔、施特劳斯、苏萨、舒伯特等，完整名单见 [CREDITS.md](CREDITS.md)）。每局开始随机抽一首（不与上局重复），一首播完立刻随机下一首、永不循环，与关卡无关；只加载当前播放的那首。等级越高播放速度小幅提升（上限 +6%），M 键静音

## 特性

- 7-bag 随机、Hold、Next 队列 ×5（无落点提示，靠自己判断）
- SRS 风格旋转 + 踢墙、Lock delay、DAS/ARR 键盘手感
- 连消 Combo、Back-to-Back、T-Spin 判定、等级加速
- 消行粒子、Tetris 震屏、硬降拖影、下落方块带小怪兽眼睛（还会眨眼）
- 移动/旋转丝滑动画（逻辑瞬时判定，渲染层插值），无网格、无落点提示、无飘字横幅，界面极简英文
- 最高分存 localStorage，手机布局不滚屏

## 工程

```
index.html          页面（相对路径引用，子路径 /tetris/ 下可跑）
css/style.css       样式与响应式布局
js/logic.js         纯游戏逻辑（浏览器和 Node 共用）
js/game.js          渲染、音乐播放、音效、键盘/触摸输入
audio/              公共领域经典音乐 mp3（见 CREDITS.md）
tests/logic.test.js node:test 单元测试（消行/踢墙/7-bag/计分/hold/game over…）
tools/playtest.mjs  启发式 bot 自动打多局，统计难度曲线
tools/browser-test.mjs 无头浏览器模拟键盘+触摸并截图
tools/music-test.mjs   无头浏览器验证每局随机选曲、播完自动切歌不循环
```

```bash
node --test "tests/*.test.js"   # 跑测试
node tools/playtest.mjs --games 20 --skill regular   # bot 试玩
```

GitHub Actions：push 后自动跑测试（`test.yml`）并部署 Pages（`pages.yml`）。
每轮迭代的试玩数据和调优记录见 [PLAYTEST.md](PLAYTEST.md)。

xiaomonsteer org 出品，Muse 是 admin 🐂
