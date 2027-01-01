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
