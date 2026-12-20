# dsh-genn-go

无限N代（dsh-infinite-gen-n）的 dsh-go 手机版移植。当前 3.0.12，对齐上游 v3.0.4。

桌面版那套 Electron asar、换包、PowerShell 计划任务在手机上都用不到，全去掉了；proot 里能跑的部分保留。

## 功能

四层结构，每层可单独开关：

- **提示词注入**：往 system prompt 前插正文，正文可编辑，可按模型选变体
- **引擎补丁**：72 条字符串替换，改前自动备份，改完 `node --check`，失败当场回滚
- **回复层**：历史清洗、拒答续跑、截断打捞
- **策略层**：五档热切换（N3.5 / 准则 / N3 / 规范 / 高强），改配置即生效，不用重启；支持 local / global 生效范围和首轮思考档

## 安装

```sh
sh install.sh --dry   # 先预演，看会改哪些文件
sh install.sh         # 装
```

装完重启引擎。注入层默认是关的——装上不等于开启，面板点「一键开启」或敲 `/genn on`。

## 使用

入口在侧边栏「无限N代」面板，或者用命令：

```
/genn status     状态总览
/genn on | off   开关注入
/genn strategy   看/切策略档
/genn patch      补丁管理
/genn doctor     体检
```

## 注意

- 支持的引擎版本：0.2.2-rc.1 ~ 0.3.0-rc.4。版本不在表内 `apply` 直接拒绝，不会乱改；想试先 `probe` 看命中率
- 出问题先看 `~/.dsh/dsh-genn/native-diag.log`
- 面板「检测更新」只拉本仓库，不含上游

## 许可

AGPL-3.0-or-later。上游署名见 `NOTICE`。
