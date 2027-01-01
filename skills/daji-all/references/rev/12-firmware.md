# 12 · 固件 / IoT / 硬件逆向

## 一、固件获取

| 路径 | 做法 | 适用 |
|---|---|---|
| 官网下载 | 找 `support`/`firmware`/`download` 页，抓 `*.bin`/`*.img` | 最常见的入口 |
| OTA 抓包 | 手机热点 + `tcpdump`，设备连热点跑一次更新 | 自动更新设备 |
| App 拉包 | 抓 App 的更新接口，直接下固件 URL | 智能家居 |
| 芯片直读 | CH341A/SPI 夹子读 flash | 拿到物理设备 |
| UART/JTAG | 串口登录 + 读 flash | 有调试口 |
| 从设备 dump | `dd if=/dev/mtd0 of=/tmp/x` | 已有 root |

### 1.1 OTA 抓包

```bash
# 手机开热点，设备连上，手机抓包
tcpdump -i wlan0 -s0 -w ota.pcap
# 提取所有 URL
tshark -r ota.pcap -Y http.request -T fields -e http.host -e http.request.uri | sort -u
# 有 TLS：先看证书 CN 判断是不是自家域名
tshark -r ota.pcap -Y "tls.handshake.type==11" -T fields -e x509sat.uTF8String
```

设备不校验证书时，mitmproxy 直接解；校验的话（见 13）先过 pinning。

### 1.2 SPI Flash 直读

```bash
# 识别芯片（JEDEC ID）
flashrom -p ch341a_spi
# 读两次，比对一致才可信
flashrom -p ch341a_spi -r dump1.bin
flashrom -p ch341a_spi -r dump2.bin
cmp dump1.bin dump2.bin && echo OK
# 不一致：降速重读（-p ch341a_spi:speed=100k）
```

### 1.3 UART

```bash
# 3.3V TTL，别接 5V（会烧）
picocom -b 115200 /dev/ttyUSB0
# 上电瞬间抓 bootlog
cat /dev/ttyUSB0 > boot.log &
# 波特率探测
for b in 9600 19200 38400 57600 115200 230400 460800 921600; do
  timeout 2 stty -F /dev/ttyUSB0 $b; timeout 1 cat /dev/ttyUSB0 | head -c 200 | xxd | head -3; echo "== $b"
done
```

引脚识别：GND 用万用表找（与屏蔽壳导通）、VCC 常为 3.3V、TX 在开机时会有电平抖动、RX 是输入。

## 二、解包

```bash
binwalk -e firmware.bin              # 自动提取
binwalk -Me firmware.bin             # 递归
# 手工定位
binwalk firmware.bin | head -40
# 常见：squashfs / cramfs / jffs2 / ubifs / ext4 / cpio
```

| 文件系统 | 工具 |
|---|---|
| squashfs | `unsquashfs -d out x.squashfs`（老版本用 `-comp xz`） |
| cramfs | `cramfsck -x out x.cramfs` |
| jffs2 | `jefferson -d out x.jffs2` |
| ubifs | `ubireader_extract_images` + `ubireader_extract_files` |
| ext4 | `debugfs -R "rdump / out" x.ext4` |
| cpio | `cpio -idmv < x.cpio` |
| TRX/uImage | `binwalk -e` 或 `dd` 按头偏移切 |

### 2.1 分区表

- MTD：`strings firmware.bin | grep mtd` 或找 `0x4D5444` 魔数
- GPT：`gdisk -l disk.img`
- 厂商自定义头：看前 0x100 字节的偏移表（常见 4 字节 offset + 4 字节 size 数组）

## 三、固件分析

### 3.1 第一轮

```bash
find squashfs-root -type f -perm -111 | head -50      # 可执行文件
find squashfs-root -name "*.conf" -o -name "*.cfg"    # 配置
grep -rn "password\|passwd\|admin" squashfs-root/etc  # 硬编码凭据
cat squashfs-root/etc/passwd squashfs-root/etc/shadow
strings squashfs-root/bin/busybox | grep -i "telnet\|ssh"
```

### 3.2 架构判断

```bash
file squashfs-root/bin/busybox
# ARM 32/64、MIPS（大端 mips / 小端 mipsel）、x86
```

运行需要对应架构的 qemu：

```bash
qemu-mipsel -L squashfs-root ./bin/busybox sh
# 固件里的动态库路径对不上时，chroot 进去
sudo chroot squashfs-root /bin/sh
```

### 3.3 找后门/接口

- `telnetd`、`dropbear`、隐藏的 `debug` 命令。
- Web 服务：`/www`、`/web`、`lighttpd.conf`、`nginx.conf`。
- CGI：`/www/cgi-bin/*` → 直接看有没有命令注入（`system()`、`popen()`）。
- 升级接口：`/cgi-bin/firmware` 之类，常无鉴权。

## 四、协议逆向

### 4.1 有线/无线

| 场景 | 做法 |
|---|---|
| 明文 TCP/UDP | `tcpdump` + `wireshark` 跟流 |
| 私有二进制协议 | 看前几十字节的固定头（magic/len/cmd），按字段切 |
| 蓝牙 BLE | `btmon` / `gatttool`，看 GATT 特征值 |
| Zigbee/433MHz | SDR（RTL-SDR）+ `Universal Radio Hacker` |
| CAN 总线 | `can-utils` + `candump` |

### 4.2 二进制协议拆解套路

1. 抓"同一个操作重复 3 次"的包，找**变化的字段**（计数器/时间）和**不变的字段**（cmd/长度）。
2. 改变一个业务参数（如温度设定 20→25），看哪几个字节变了 → 定位字段。
3. 长度字段常见位置：包头 2/4 字节；校验常见：末 1/2/4 字节（CRC16/和校验）。
4. 猜完用"重放 + 改一个字段"验证。

```python
# 常见结构假设，逐个试
# [magic:2][len:2][cmd:1][payload][crc16:2]
```

### 4.3 固件里的协议表

很多设备把命令表编译进二进制：

```bash
strings bin/app | grep -iE "cmd|set_|get_|report"
# 或者找 switch-case 跳转表（见 02 第五节）
```

## 五、修改固件

- 改配置（`/etc/config/*`）：直接改，重新打包。
- 加 shell（开 telnet）：改 `rcS`/`init.d` 脚本，加启动命令。
- 换文件系统：`mksquashfs` 重新压（注意压缩算法和块大小要跟原固件一致，否则设备挂不上）。

```bash
unsquashfs -d rootfs orig.squashfs
# 改内容
mksquashfs rootfs new.squashfs -comp xz -b 131072 -noappend
# 替换回固件（按原偏移，等长或重算长度/校验）
```

**回写前必须**：
1. 备份原固件。
2. 校验和在的话要重算（很多设备校验 CRC32/SHA256）。
3. 用 `flashrom -v` 先验证写入。

## 六、常见坑

| 现象 | 原因 | 解决 |
|---|---|---|
| binwalk 切碎了 | 签名/加密段 | 手动按偏移切 |
| squashfs 解不开 | 非标准压缩（LZMA 魔数变体） | 用 `-comp lzma` 或换 `sasquatch` |
| qemu 跑不起来 | 架构/字节序错 | `file` 看清楚，MIPS 分大小端 |
| 固件校验失败 | CRC/签名 | 重算校验；签名只能 patch 校验逻辑（需能改固件） |
| 刷完变砖 | 分区偏移错 | 先读原机 flash 做完整备份 |
---

> 作者：@assbl777　|　频道：@aits666
