# 格机 Checklist（前 / 中 / 后）

## 前（盘点）
- [ ] `adb devices` / `fastboot devices` 至少一路有回显
- [ ] 机型、固件号、槽位、锁状态已记
- [ ] `ls -l /dev/block/by-name/` 已存
- [ ] 备份：`persist` `modemst1` `modemst2` `fsg`（有 root 时 dd）
- [ ] 目标模式确认：userdata / factory / full

## 中（执行）
- [ ] 串号匹配（wipe.sh 已校验）
- [ ] `fastboot erase userdata OKAY`
- [ ] `fastboot erase metadata OKAY`（与 userdata 配对）
- [ ] `fastboot erase cache OKAY`
- [ ] `fastboot erase frp OKAY`（需要时）
- [ ] `fastboot reboot OKAY`

## 后（复测）
- [ ] 能亮屏、过 logo、进系统
- [ ] `adb shell 'ls /sdcard'` 为空
- [ ] `getprop gsm.version.baseband` 非空
- [ ] `getprop ro.boot.slot_suffix` 正确
- [ ] 首次开机 3–10 分钟内完成

## 出问题对照
| 现象 | 翻哪卷 |
|---|---|
| 卡 logo | `03-刷机与救砖.md` §8 |
| 无信号 / IMEI 空 | `01-分区与不可逆面.md` §3 |
| 进不去 fastboot | `03-刷机与救砖.md` §1 砖级 |
| EDL 不识别 | `03-刷机与救砖.md` §4 |
