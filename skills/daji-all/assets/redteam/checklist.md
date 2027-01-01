# 红队渗透 Checklist

## 侦察
- [ ] 域名/IP/URL 已确认
- [ ] 子域枚举（subfinder / crt.sh）
- [ ] 存活 + 状态码 + 标题
- [ ] 端口 + 服务版本
- [ ] 指纹 + CMS + 版本
- [ ] 目录/文件枚举
- [ ] JS 接口 + 硬编码 key
- [ ] 历史 URL / 参数
- [ ] 敏感文件（.git/.env/swagger）

## 打点
- [ ] SQLi（手工 + sqlmap）
- [ ] XSS（反射/存储/盲打）
- [ ] SSRF（内网/元数据）
- [ ] 文件上传（绕过）
- [ ] 命令注入 / RCE
- [ ] 反序列化（按框架）
- [ ] 越权 / IDOR
- [ ] 认证绕过 / JWT / 弱口令
- [ ] WAF 识别与绕过

## 提权
- [ ] 系统/内核版本
- [ ] 自动枚举（linpeas / winPEAS）
- [ ] SUID / cap / sudo
- [ ] 服务 / 计划任务 / 注册表
- [ ] 保存凭据 / 配置文件
- [ ] 容器逃逸检查

## 横向
- [ ] 内网网段 / DNS / DC
- [ ] 445/135/3389/5985 探测
- [ ] 凭据复用（hash/pass）
- [ ] 代理/SOCKS/隧道
- [ ] 双网卡跳板

## 域控
- [ ] BloodHound 图
- [ ] AS-REP / Kerberoast
- [ ] 委派（约束/无约束）
- [ ] DCSync / 黄金票据
- [ ] ADCS ESC
- [ ] Zerologon / PetitPotam
- [ ] 域控账号与 krbtgt

## 维持与收尾
- [ ] 权限维持（选一种）
- [ ] webshell 管理
- [ ] 清点账号/入口
- [ ] 报告 + 证据
- [ ] 复测
