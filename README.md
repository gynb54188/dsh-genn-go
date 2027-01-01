# dsh-genn-go

「无限N代」手机版。原样搬进 dsh-go，proot 里能跑的一个不落。

版本 3.1.5，对齐上游 v3.1.5。

## 装

```sh
git pull
sh install.sh
```

重启引擎 → 侧边栏「无限N代」→ 点「一键开启」。注入默认关闭，不点不生效。

## 面板

- **状态**：一句话结论、补丁 N/M、版本信息、一键开启 / 还原 / 更新
- **策略**：九档热切换、生效范围、首轮思考档、技能开关（当前显示「开（36 个）」）
- **关于**：仓库地址、检测更新、回复层三机制

更新按钮可自举：点它直接拉新版本，不用 git。

## 九档

N3.6 白 无限（默认）/ 准则 / N3 / 规范 / 高强 / Kovak 直答 / DaJi 作业手册 v7.0 / 6.1Sol / 6.3逆。切档即生效，不用重启。切到 DaJi 会自动开启技能开关并只挂 daji-all 技能包；6.1Sol / 6.3逆 两档独立，不绑技能包。

范围 `local` 只给破甲会话注入，`global` 全给。首轮思考档默认兜 low。

## 内置技能

36 个，游戏 / 逆向 / 渗透 / 移动 / 授权 / 办公 / 满载作业手册都有。开关在面板「策略」页，独立于注入层。

## 补丁

72 条 216 处，改前备份、改完逐文件 `node --check`、不过当场回滚。实测 67/68（DSH 0.3.0-rc.4）。

```sh
node patches/genn-patch.mjs probe    # 看逐条
```

## 命令

```
/genn status    状态
/genn on|off    开关注入
/genn strategy  策略档
/genn update    检查更新
/genn doctor    体检
```

## 支持引擎

0.2.2-rc.1 ~ 0.3.0-rc.4。表外版本 apply 直接拒。

## 排障

| 现象 | 处理 |
|---|---|
| 面板没出来 | 看 `~/.dsh/dsh-genn/native-diag.log` 的 `dshgo-enter` 行 |
| 注入没反应 | `/genn status` 看 `enabled` / `bytes` |
| 补丁打不上 | `probe` 看状态词 |
| 版本号新、行为旧 | 没重启 |

## 界面（维护者）

原生面板走 `go.panel(id, { view, data, actions })`，视图是声明式 JSON，节点只有 `text` / `actions` / `callout` / `stack` / `collapsible` / `divider` / `metric` / `tabs` 八种。菜单入口必须在 `package.json` 的 `dshGo` 清单里声明。按钮字段 `{ label, action, icon, style }`，actions 块上限 4 个，慢操作用 deferred。Web 客户端面板另有液态玻璃样式（`lib/glass.js`），`node scripts/glass-preview.mjs` 可生成预览页。

## 许可证

AGPL-3.0-or-later，上游署名见 `NOTICE`。
