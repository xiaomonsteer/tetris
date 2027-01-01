# 试玩与迭代记录

三轮迭代，每轮：做好 → 测试 → 发布上线 → 试玩线上版（bot 多局 + 无头浏览器键盘/触摸 + 截图）→ 记录问题 → 下一轮改进。

## 第 1 轮

### 发布前本地验证
- 单元测试：14 个全过（消行、Tetris、Combo、踢墙、Hold、Lock delay、7-bag、Game Over 等）。
- 本地子路径验证：项目挂在 `/tetris/` 下，index/css/js 均 200，无 console 错误。
- 无头浏览器：键盘打 6 块、触摸点按/滑动/快滑硬降均生效；手机视口截图发现两侧面板被裁 → 已修响应式（面板 74px、棋盘 52vw），复测通过。NEXT 第 5 个预览被裁 → 画布加高修复。

### Bot 试玩（发布前，本地逻辑）
启发式 bot（落点搜索 + 人类操作延迟 + 真实重力/Lock delay）：

| 水平 | 局数 | 平均消行 | 平均等级 | 平均存活 |
|---|---|---|---|---|
| casual（190ms/步，10% 失误） | 10 | 165.6 | 17.1 | 399s |
| regular（125ms/步，4% 失误） | 20 | 315.7 | 32.3 | 483s |
| pro（75ms/步，1% 失误） | 10 | 748.0 | 75.3 | 662s（多局撞 12 分钟上限） |

### 发现的问题
1. **后期难度封顶**：重力到 20 级停在 48ms/格不再加速，regular bot 平均打 8 分钟、pro 基本打不死。真人比 bot 弱，但高手会觉得无聊，需要 20 级后继续加速 + 缩短 Lock delay。
2. 前期（1–10 级）节奏合理：casual 能活约 6 分钟以上，新手友好。

（线上试玩结果与第 2 轮改进见下。）

### 第 1 轮发布状态（卡在 token 权限）
- 仓库已建：https://github.com/xiaomonsteer/tetris ，游戏文件已全部推上 main（contents API）。
- 推 `.github/workflows/*.yml` 返回 **403 Resource not accessible by personal access token**：token 缺 Workflows 权限。
- 开 GitHub Pages 返回同样的 **403**：token 缺 Pages 权限。线上 https://xiaomonsteer.github.io/tetris/ 目前 404。
- git trees API 同样 403，contents API 可用。
- 需要用户给这个 fine-grained token 补 Repository permissions：**Workflows: Read and write**、**Pages: Read and write**（Actions 读取已通）。补完后重新发布即可走 Actions 测试 + Pages 部署。

### 第 1 轮线上试玩（2026-12-31，权限补齐后）
- 推 workflow 文件成功（201），Pages 以 Actions 部署开启（build_type=workflow）。
- Actions：Test 绿、Deploy GitHub Pages 成功。线上 https://xiaomonsteer.github.io/tetris/ 返回 200，四个资源文件与本地逐字节一致。
- 无头浏览器玩线上部署的同一份文件（挂 /tetris/ 子路径）：键盘打 6 块、触摸点按/滑动/快滑硬降全生效，无 console 错误。手机截图画面完整，但棋盘偏小、下方留白多。
- Bot 复测 regular 5 局：平均 271.6 行/421s，有局撞 12 分钟上限，确认后期难度封顶问题。

## 第 2 轮
### 改动（按第 1 轮试玩数据）
1. **后期难度**：重力表从 20 级延伸到 30 级（48ms → 15ms 地板），Lock delay 15 级后每级 -15ms 到 320ms 地板。第一版压太狠（pro 748→257 行），放缓一档后定版。
2. **手感**：DAS 140→120ms、ARR 33→28ms，键盘横移更跟手。
3. **音乐**：BPM 上限 186→196、爬升放缓，后期更燃但不失控。
4. **手机画面**：棋盘 52vw→58vw（带高度约束），侧栏 74→68px，留白减少。
5. 新增 2 个单元测试（后期重力、Lock delay 地板），共 16 个。

### Bot 试玩（本地，10 局/档）
| 水平 | 平均消行 | 平均等级 | 平均存活 |
|---|---|---|---|
| casual | 165.7 | 17.1 | 399s（与第 1 轮基本一致，新手不受影响） |
| regular | 223.2 | 22.9 | 349s（第 1 轮 315.7 行/483s） |
| pro | 275.3 | 28.2 | 253s（第 1 轮 748 行多局撞上限） |

难度曲线成立：越强消行越多、用时越短，没人能永生。

### 第 2 轮线上试玩
- Actions Test 绿、Deploy 成功；线上四文件与本地第 2 轮逐字节一致（cache-busting 拉取核对，含新重力表）。
- 无头浏览器键盘/触摸全生效、无 console 错误；手机截图棋盘明显变大、留白减少。
- 剩余可打磨：堆高时没有危险感、结算信息单薄、切后台会白白死掉、缺全清这种高光时刻。

## 第 3 轮
### 改动
1. **危险警告**：堆高 ≥15 行时棋盘边框红色脉冲发光，心跳感拉满。
2. **Perfect Clear 全清**：消行后棋盘全空 +3500×等级，粉色大字飘字 + 强震屏。
3. **结算战报**：游戏结束显示 TETRIS/T-Spin/最高连消/全清次数。
4. **切后台自动暂停**：切 App、锁屏不再白死。
5. 新增 2 个单元测试（全清、堆高），共 18 个。
